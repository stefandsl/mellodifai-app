"""Export Playwright action timing and failure locations without captured data."""
from collections import deque
from http import HTTPStatus
from urllib.parse import urlsplit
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
SPEC_LENGTHS = {p.name: len(p.read_text(encoding="utf-8").splitlines())
                for p in Path("apps/web/e2e").rglob("*.spec.ts")}
DOCUMENT_ROUTES = {"/", "/create", "/library", "/projects/new", "/projects/[id]"}
READY_STATES = {"loading", "interactive", "complete"}
HTTP_METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"}
HTTP_STATUSES = {status.value for status in HTTPStatus}


def spec_name(path):
    name = re.split(r"[/\\]", path)[-1]
    return name if name in SPEC_LENGTHS else "test"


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


def request_route(url):
    try:
        path = urlsplit(url).path
    except (ValueError, TypeError):
        return "other"
    if path in DOCUMENT_ROUTES:
        return path
    if re.fullmatch(r"/projects/[^/]+", path):
        return "/projects/[id]"
    for prefix in ("/_next/", "/media/", "/rest/v1/"):
        if path.startswith(prefix):
            return prefix + "*"
    return "other"


def export_browser(directory, dest):
    document = {}
    source = directory / "document-state.json"
    if source.is_file():
        document = json.loads(source.read_text(encoding="utf-8"))
    route = document.get("route")
    state = document.get("readyState")
    requests = deque(maxlen=10)
    trace = directory / "trace.zip"
    if trace.is_file():
        with ZipFile(trace) as archive:
            for name in archive.namelist():
                if not re.fullmatch(r"(?:[0-9]+-)?trace\.network", name):
                    continue
                with archive.open(name) as stream:
                    for line in stream:
                        try:
                            row = json.loads(line)
                        except ValueError:
                            continue
                        if row.get("type") != "resource-snapshot":
                            continue
                        snapshot = row["snapshot"]
                        request = snapshot["request"]
                        method = request.get("method")
                        status = snapshot.get("response", {}).get("status")
                        requests.append({
                            "route": request_route(request.get("url", "")),
                            "method": method if isinstance(method, str) and method in HTTP_METHODS else "other",
                            "status": status if type(status) is int and status in HTTP_STATUSES else "unknown",
                        })
    if document or requests:
        (dest / "browser.json").write_text(json.dumps({
            "document": {
                "route": route if isinstance(route, str) and route in DOCUMENT_ROUTES else "other",
                "readyState": state if isinstance(state, str) and state in READY_STATES else "unknown",
            },
            "requests": list(requests),
        }), encoding="utf-8")


def export_context(source, dest):
    raw = source.read_text(encoding="utf-8")
    lines = ["# Playwright failure context", ""]
    location = re.search(r"^- Location: (.+?):(\d+):(\d+)$", raw, re.M)
    if location:
        lines.append(f"Test at {spec_name(location[1])}:{location[2]}:{location[3]}")
    limit = SPEC_LENGTHS.get(spec_name(location[1]), 0) if location else 0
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
    dirs = {p.parent for pattern in ("error-context.md", "trace.zip")
            for p in results.rglob(pattern)}
    for index, directory in enumerate(sorted(dirs), start=1):
        dest = output / f"failure-{index}"
        dest.mkdir()
        export_browser(directory, dest)
        for filename, writer in (("trace.zip", export_trace), ("error-context.md", export_context)):
            if (directory / filename).is_file():
                writer(directory / filename, dest / filename)


if __name__ == "__main__":
    export(Path(sys.argv[1]), Path(sys.argv[2]))
