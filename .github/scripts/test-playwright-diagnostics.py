"""Exercise the failure-only artifact exporter with hostile trace fields."""
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

export = runpy.run_path(str(Path(__file__).with_name("playwright-diagnostics.py")))["export"]


class DiagnosticExportTest(unittest.TestCase):
    def test_artifact_names_are_unique_across_browsers_and_run_attempts(self):
        workflow = Path(".github/workflows/ci.yml").read_text(encoding="utf-8")
        step = workflow.split("- name: Upload Playwright failure diagnostics", 1)[1].split("\n      - ", 1)[0]
        template, = (line.strip().removeprefix("name: ") for line in step.splitlines()
                     if line.strip().startswith("name: "))
        names = {template.replace("${{ matrix.browser }}", browser).replace("${{ github.run_attempt }}", attempt)
                 for browser in ("chromium", "firefox", "webkit") for attempt in ("1", "2")}
        self.assertEqual(len(names), 6)

    def test_context_line_must_belong_to_the_spec_and_source_section(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            raw.mkdir()
            limit = len(Path("apps/web/e2e/owner-journey.spec.ts").read_text(encoding="utf-8").splitlines())
            (raw / "error-context.md").write_text(
                f"# Test info\n\n- Location: /tmp/owner-journey.spec.ts:24:1\n# Page snapshot\n> 654321 | secret\n> 27 | decoy\n"
                f"# Test source\n\n```ts\n> 203 | code\n> {limit+1} | outside\n```\n# Other\n> 31 | decoy"
            )
            export(raw, root / "safe")
            lines = (root / "safe/failure-1/error-context.md").read_text().splitlines()
            self.assertEqual([s for s in lines if s.startswith("Failed at")], ["Failed at source line 203"])

    def test_location_requires_header_and_bounded_coordinates(self):
        spec = "owner-journey.spec.ts"
        size = len(Path("apps/web/e2e", spec).read_text(encoding="utf-8").splitlines())
        for context in (
            f"# Instructions\n- Location: {spec}:24:1\n# Test info",
            "x" * 8192 + f"\n# Test info\n\n- Location: {spec}:24:1",
            f"# Test info\n\n# Page snapshot\n- Location: {spec}:24:1",
            f"# Test info\n\n- Location: {spec}:{size + 1}:1",
            f"# Test info\n\n- Location: {spec}:24:1234567",
            f"# Test info\n\n- Location: {spec}:24:98765",
            "# Test info\n\n- Location: unknown.spec.ts:1:1",
        ):
            with self.subTest(context=context), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / "error-context.md").write_text(context)
                export(root, root / "safe")
                lines = (root / "safe/failure-1/error-context.md").read_text().splitlines()
                self.assertFalse(any(line.startswith("Test at") for line in lines))

    def test_document_and_recent_requests_have_only_fixed_values(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            raw.mkdir()
            source = raw / "browser-facts.json"
            source.write_text(json.dumps({
                "document": {"route": "/projects/[id]", "readyState": "interactive", "secret": "canary"},
                "requests": [{"route": "/create", "method": "PUT", "status": 201}] * 15 + [
                    {"route": "/projects/[id]", "method": "POST", "status": 503, "headers": ["canary"],
                     "url": "/projects/canary?code=canary", "body": "canary"},
                    {"route": "/projects/canary", "method": "canary", "status": 654321},
                ],
            }))
            export(raw, root / "safe")
            facts = json.loads((root / "safe/failure-1/browser.json").read_text())
            self.assertEqual(facts["document"], {"route":"/projects/[id]","readyState":"interactive"})
            self.assertEqual(len(facts["requests"]), 10)
            self.assertEqual(facts["requests"][-2:], [
                {"route":"/projects/[id]","method":"POST","status":503},
                {"route":"other","method":"other","status":"unknown"}])
            self.assertNotIn("canary",json.dumps(facts))
            source.write_text(json.dumps({"document": {"route": "/projects/canary", "readyState": "canary"}}))
            export(raw, root / "second")
            self.assertEqual(json.loads((root / "second/failure-1/browser.json").read_text())["document"],
                             {"route":"other","readyState":"unknown"})

    def test_only_timings_and_reviewable_locations_survive(self):
        secret = "synthetic-credential-canary"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw" / secret
            raw.mkdir(parents=True)
            with ZipFile(raw / "trace.zip", "w") as archive:
                archive.writestr("test.trace", "\n".join(map(json.dumps, [
                    {"type": "context-options", "version": 10, "options": {"token": secret}},
                    {"type": "before", "class": "Frame", "method": "goto",
                     "callId": secret, "title": secret, "startTime": 23,
                     "params": {"url": secret, "cookies": [secret]},
                     "stack": [{"file": f"/{secret}/rerender.spec.ts", "line": 262}]},
                    {"type": "after", "callId": secret, "endTime": 42,
                     "error": {"message": secret}},
                ])))
                archive.writestr("trace.network", secret)
                archive.writestr("attachments/private", secret)
            (raw / "error-context.md").write_text(
                f"# Test info\n\n- Location: /{secret}/rerender.spec.ts:32:1\n# Test source\n\n```ts\n> 262 | {secret}\n```"
            )
            output = root / "export"
            export(root / "raw", output)
            files = sorted(p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file())
            self.assertEqual(files, ["failure-1/error-context.md", "failure-1/trace.zip"])
            context = (output / files[0]).read_text()
            self.assertNotIn(secret, context)
            self.assertIn("rerender.spec.ts:32:1", context)
            self.assertIn("source line 262", context)
            with ZipFile(output / files[1]) as safe:
                self.assertEqual(safe.namelist(), ["test.trace"])
                data = safe.read("test.trace")
                self.assertNotIn(secret.encode(), data)
                _, before, after = map(json.loads, data.splitlines())
                self.assertEqual((before["method"], before["startTime"], after["endTime"]), ("goto", 23, 42))
                self.assertEqual(before["callId"], after["callId"])
                self.assertEqual(before["stack"][0]["line"], 262)


if __name__ == "__main__":
    unittest.main()
