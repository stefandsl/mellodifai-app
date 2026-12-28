"""Exercise the launcher test harness without launching the app."""

import ctypes
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("runner", Path(__file__).with_name("run-inspector.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class InspectorTests(unittest.TestCase):
    def test_job_kills_children_when_its_last_handle_closes(self):
        assign = runner.assign

        def inspect(job, handle):
            limits = runner.ExtendedLimits()
            runner.query_info(job, 9, ctypes.byref(limits), ctypes.sizeof(limits), None)
            self.assertTrue(limits.basic.flags & runner.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)
            assign(job, handle)

        with patch.object(runner, "assign", side_effect=inspect) as assignment:
            self.assertEqual(runner.run(b"pass", [], 5000), 0)
            assignment.assert_called_once()

    def test_assigns_the_publicly_opened_process_handle(self):
        opened_handles = []
        open_process = runner.open_process
        assign = runner.assign

        def record_handle(access, inherit, pid):
            handle = open_process(access, inherit, pid)
            opened_handles.append(handle)
            return handle

        def inspect(job, handle):
            self.assertEqual(opened_handles, [handle])
            assign(job, handle)
            self.assertEqual(runner.active_processes(job), 1)

        with (
            patch.object(runner, "open_process", record_handle),
            patch.object(runner, "assign", side_effect=inspect) as assignment,
        ):
            self.assertEqual(runner.run(b"raise SystemExit(7)", [], 5000), 7)
            assignment.assert_called_once()

    def test_missing_exit_notification_checks_accounting_until_empty(self):
        with (
            patch.object(runner, "active_processes", side_effect=[2, 1, 0]) as count,
            patch.object(runner, "wait", return_value=258) as wait,
        ):
            self.assertEqual(runner.run(b"pass", [], 5000), 0)
            self.assertEqual(count.call_count, 3)
            self.assertTrue(all(0 < call.args[1] <= 5000 for call in wait.call_args_list))

    def test_expired_inspector_gets_a_fresh_cleanup_budget(self):
        with (
            patch.object(runner.time, "monotonic", side_effect=[100, 101, 102, 102]),
            patch.object(runner, "active_processes", side_effect=[1, 0]),
            patch.object(runner, "wait", return_value=258) as wait,
            self.assertRaises(runner.subprocess.TimeoutExpired),
        ):
            runner.run(b"import threading; threading.Event().wait()", [], 1, 1000)
        wait.assert_called_once()

    def test_still_active_at_deadline_raises(self):
        with patch.object(runner, "active_processes", side_effect=[2, 0]), patch.object(runner, "wait", return_value=258):
            with self.assertRaisesRegex(TimeoutError, "2 active"):
                runner.wait_for_empty(None, runner.time.monotonic())


if __name__ == "__main__":
    unittest.main()
