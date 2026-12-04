"""Export Playwright action timing and failure locations without captured data."""
from http import HTTPStatus
import json
import re
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

# Trace parameters, cookies, URLs, attachments, source, and even action titles
# can carry credentials. Construct fresh records exclusively from this schema.
METHODS = set("""
    hook fixture pw:api expect click press fill goto reload waitForSelector
    newPage close addCookies setViewportSize evaluateExpression waitForTimeout
    dispatchEvent check selectOption screenshot setInputFiles test.step
""".split())
CLASSES = {"Test", "Page", "Frame", "Browser", "BrowserContext", "APIRequestContext"}
# Playwright columns count UTF-16 code units, including a possible end-of-line position.
SPEC_COLUMNS = {
    p.name: [1 + len(line.encode("utf-16-le")) // 2
             for line in p.read_text(encoding="utf-8").splitlines()]
    for p in Path("apps/web/e2e").rglob("*.spec.ts")
}
DOCUMENT_ROUTES = {"/", "/create", "/library", "/projects/new", "/projects/[id]"}
READY_STATES = {"loading", "interactive", "complete"}
HTTP_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"}
HTTP_STATUSES = {status.value for status in HTTPStatus}


def spec_name(path):
    name = re.split(r"[/\\]", path)[-1]
    return name if name in SPEC_COLUMNS else "test"


def safe_record(row, ids):
    kind = row["type"]
    if kind == "context-options":
        return {
            "type": kind, **numbers(row, "version"), "options": {},
            "origin": "testRunner" if row.get("origin") == "testRunner" else "library",
            "browserName": row.get("browserName") if row.get("browserName") in
            {"chromium", "firefox", "webkit"} else "",
            **numbers(row, "wallTime", "monotonicTime"),
        }
    if kind not in {"before", "after"}:
        return None
    record = {"type": kind}
    for key in ("callId", "parentId", "pageId"):
        if key in row:
            record[key] = ids.setdefault(row[key], f"id@{len(ids)}")
    if kind == "before":
        method = row.get("method")
        record.update({
            "class": row["class"] if row.get("class") in CLASSES else "Action",
            "method": method if method in METHODS else "step",
            "params": {}, **numbers(row, "startTime"),
            "stack": [
                {"file": spec_name(frame["file"]), **numbers(frame, "line", "column")}
                for frame in row.get("stack", []) if "file" in frame
            ],
        })
    else:
        record.update(numbers(row, "endTime"))
        if row.get("error"):
            record["error"] = {"name": "Error", "message": "Action failed"}
    return record


def numbers(row, *keys):
    return {key: row[key] for key in keys if type(row.get(key)) in (int, float)}


def export_trace(source, dest):
    ids = {}
    with ZipFile(source) as raw, ZipFile(dest, "x", ZIP_DEFLATED) as safe:
        for name in raw.namelist():
            if not re.fullmatch(r"(test|(?:[0-9]+-)?trace)\.trace", name):
                continue
            with raw.open(name) as original, safe.open(name, "w") as out:
                for line in original:
                    row = safe_record(json.loads(line), ids)
                    if row:
                        out.write(json.dumps(row).encode() + b"\n")


def allowed(value, choices, fallback):
    return value if isinstance(value, str) and value in choices else fallback


def export_browser(source, dest):
    facts = json.loads(source.read_text(encoding="utf-8"))
    document = facts.get("document", {})
    routes = DOCUMENT_ROUTES | {"/_next/*", "/media/*", "/rest/v1/*"}
    requests = []
    for row in facts.get("requests", [])[-10:]:
        status = row.get("status")
        requests.append({
            "route": allowed(row.get("route"), routes, "other"),
            "method": allowed(row.get("method"), HTTP_METHODS, "other"),
            "status": status if type(status) is int and status in HTTP_STATUSES else "unknown",
        })
    dest.write_text(json.dumps({
        "document": {
            "route": allowed(document.get("route"), DOCUMENT_ROUTES, "other"),
            "readyState": allowed(document.get("readyState"), READY_STATES, "unknown"),
        },
        "requests": requests,
    }), encoding="utf-8")


def export_context(source, dest):
    raw = source.read_text(encoding="utf-8")
    lines = ["# Playwright failure context", ""]
    # Playwright writes metadata before the first content section.
    limit = 0
    header = raw[:8192]
    if len(raw) > len(header):
        header = header.rpartition("\n")[0]
    in_metadata = False
    for line in header.splitlines():
        if line.startswith("#"):
            if line == "# Instructions" and not in_metadata:
                continue
            if line != "# Test info" or in_metadata:
                break
            in_metadata = True
        if not in_metadata:
            continue
        location = re.fullmatch(r"- Location: (.+?):([1-9][0-9]{0,5}):([1-9][0-9]{0,5})", line)
        if location:
            name = spec_name(location[1])
            columns = SPEC_COLUMNS.get(name, [])
            row, col = int(location[2]), int(location[3])
            if row <= len(columns) and col <= columns[row - 1]:
                limit = len(columns)
                lines.append(f"Test at {name}:{location[2]}:{location[3]}")
            break
    in_fence = False
    source_heading = False
    source_fence = False
    for line in raw.splitlines():
        if line.startswith("```"):
            source_fence = not in_fence and source_heading and line == "```ts"
            in_fence = not in_fence
            source_heading = False
        elif not in_fence and line.strip():
            source_heading = line == "# Test source"
        elif source_fence:
            marker = re.match(r"^>[ \t]*([1-9][0-9]{0,5})[ \t]*\|", line)
            if marker and int(marker[1]) <= limit:
                lines.append(f"Failed at source line {marker[1]}")
    for matcher in ("toBeVisible", "toHaveValue", "toHaveAttribute", "toHaveText",
                    "toBeEnabled", "toEqual", "toBe", "toHaveCount"):
        if f".{matcher}(" in raw.partition("# Test source")[0]:
            lines.append(f"Assertion: {matcher}")
    # Only output fixed UI labels from the page snapshot, never arbitrary page text.
    snapshot = raw.partition("# Page snapshot")[2].partition("# Test source")[0]
    for label in ("Nuovo render", "Approva video", "Agents", "Agenti"):
        if f'"{label}"' in snapshot:
            lines.append(f"Visible in snapshot: {label}")
    dest.write_text("\n".join(lines) + "\n", encoding="utf-8")


def export(results, output):
    # Fail closed if another invocation already populated the upload directory.
    output.mkdir(parents=True, exist_ok=False)
    dirs = {p.parent for pattern in ("error-context.md", "trace.zip", "browser-facts.json")
            for p in results.rglob(pattern)}
    for index, directory in enumerate(sorted(dirs), start=1):
        dest = output / f"failure-{index}"
        dest.mkdir()
        facts = directory / "browser-facts.json"
        if facts.is_file():
            export_browser(facts, dest / "browser.json")
        for filename, writer in (("trace.zip", export_trace), ("error-context.md", export_context)):
            if (directory / filename).is_file():
                writer(directory / filename, dest / filename)


if __name__ == "__main__":
    export(Path(sys.argv[1]), Path(sys.argv[2]))
