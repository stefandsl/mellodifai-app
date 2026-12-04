"""Exercise the failure-only artifact exporter with hostile trace fields."""
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

export = runpy.run_path(str(Path(__file__).with_name("playwright-diagnostics.py")))["export"]


class DiagnosticExportTest(unittest.TestCase):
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
                f"- Location: /{secret}/rerender.spec.ts:32:1\n# Test source\n> 262 | {secret}"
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
