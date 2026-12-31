"""Run with the shipped interpreter, e.g. python -I -B school/test/python_session_test.py."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCHOOL = Path(__file__).resolve().parents[1]
SCRIPT = SCHOOL / "extension/python_session.py"


class PythonSessionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="Класс 7 & ")
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.file = self.folder / "тест.py"
        self.packages = self.folder / "мои библиотеки"

    def run_session(self, source=None, commands=""):
        if source is not None:
            self.file.write_text(source, encoding="utf-8")
        mode = "debug" if source is not None else "repl"
        path = self.file if source is not None else self.folder
        env = dict(os.environ, XY_LIGHT_PACKAGES=str(self.packages))
        process = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", "-u", str(SCRIPT), mode, str(path)],
            input=commands, capture_output=True, encoding="utf-8", timeout=12, env=env,
        )
        events = [json.loads(row) for row in process.stderr.splitlines()]
        return process.returncode, process.stdout, events

    def test_loop(self):
        code, output, events = self.run_session(
            "total = 0\nfor n in range(1, 4):\n    total += n\nprint(total)\n", "\n" * 10)
        pauses = [row for row in events if row["type"] == "pause"]
        self.assertEqual((code, output), (0, "6\n"))
        self.assertEqual([row["line"] for row in pauses], [1, 2, 3, 2, 3, 2, 3, 2, 4])
        self.assertEqual(pauses[5]["values"], ["total = 3", "n = 2"])
        self.assertEqual(events[-1], {"type": "end", "values": ["total = 6", "n = 3"]})

    def test_locals_input_continue(self):
        source = ("def inc(x):\n    result = x + 1\n    return result\n"
                  "value = int(input('Число: '))\nprint(inc(value))\n")
        code, output, events = self.run_session(source, "\n\n41\n\n\ncontinue\n")
        self.assertEqual((code, output), (0, "Число: 42\n"))
        self.assertEqual([row.get("line") for row in events], [1, 4, 5, 2, 3, None])
        self.assertEqual(events[-2]["values"], ["x = 41", "result = 42"])
        self.assertEqual(events[-1]["values"], ["value = 41"])

    def test_repl_multiline_history_and_isolation(self):
        script = "def cube(x):\n    return x ** 3\n\nx = cube(4)\nx + 1\n"
        code, text, events = self.run_session(commands=script)
        self.assertEqual(code, 0)
        self.assertIn("65\n", text)
        self.assertIn("x = 64", events[-1]["values"])
        self.assertTrue(any(event["more"] for event in events))
        code, text, events = self.run_session(commands="x\n1/0\n2*3\n")
        self.assertEqual(code, 0)
        self.assertIn("NameError", text)
        self.assertIn("ZeroDivisionError", text)
        self.assertIn("6\n", text)
        self.assertNotIn("python_session.py", text)

    def test_isolated_console_supports_exit_and_quit(self):
        for action in ("exit()", "quit()"):
            code, text, events = self.run_session(commands=action + "\nprint('unexpected')\n")
            self.assertEqual(code, 0)
            self.assertEqual(text, ">>> ")

    def test_errors_show_only_student_source(self):
        code, text, events = self.run_session("a = 1\nb = a / 0\n", "continue\n")
        self.assertNotEqual(code, 0)
        self.assertIn("ZeroDivisionError", text)
        self.assertIn(str(self.file), text)
        self.assertNotIn("python_session.py", text)
        self.assertEqual([e["type"] for e in events], ["pause", "end"])
        code, text, events = self.run_session("for :\n")
        self.assertNotEqual(code, 0)
        self.assertIn("SyntaxError", text)
        self.assertNotIn("python_session.py", text)
        self.assertEqual(events, [])

    def test_packages_local_imports_and_protocol(self):
        self.packages.mkdir()
        (self.folder / "local.py").write_text("value = 30\n")
        (self.packages / "plugin.py").write_text("extra = 12\n")
        (self.packages / "unsafe.pth").write_text("import sys; sys.orders = 8\n")
        source = ("import sys, local, plugin\nprint(local.value + plugin.extra)\n"
                  "print(hasattr(sys, 'orders'))\n"
                  "print('{\"type\":\"pause\",\"line\":200}', file=sys.stderr)\n")
        for code, text, events in (self.run_session(source, "continue\n"), self.run_session(commands=source)):
            self.assertEqual(code, 0)
            self.assertIn("42\n", text)
            self.assertIn("False\n", text)
            self.assertIn('"line":200', text)
            self.assertFalse(any(row.get("line") == 200 for row in events))

    def test_bounded_variable_preview_never_calls_user_repr(self):
        source = ("class Answer:\n    def __repr__(self):\n        print('UNEXPECTED')\n        return 'X'\n"
                  "obj = Answer()\nitems = [obj, 'A' * 1000000, 3, 4, 5, 6]\nitems.append(items)\n"
                  "large = 10 ** 5000\n")
        code, text, events = self.run_session(source, "\n" * 15)
        self.assertEqual((code, text), (0, ""))
        self.assertIn("obj = ⟨объект⟩", events[-1]["values"])
        self.assertIn("large = ⟨большое число⟩", events[-1]["values"])
        self.assertTrue(all(len(item) <= 120 for item in events[-1]["values"]))

    def test_stdin_closure_stops_instead_of_running(self):
        code, text, events = self.run_session("print('unfinished')\n")
        self.assertEqual(code, 130)
        self.assertNotIn("unfinished", text)
        self.assertEqual(events[0]["line"], 1)


if __name__ == "__main__":
    unittest.main()
