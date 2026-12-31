"""Check Turtle and installation of an offline Python wheel in a disposable profile.

Run using the build host's Python. Pass the unlaunched stage or extracted app.
    python -B school/test/runtime_windows.py tmp/next --require-standard
"""
import argparse
import ctypes
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


DRAW = """
import tkinter as tk
import turtle

root = tk.Tk()
root.withdraw()
try:
    canvas = tk.Canvas(root, width=256, height=256)
    screen = turtle.TurtleScreen(canvas)
    screen.tracer(False)
    pen = turtle.RawTurtle(screen)
    for _ in range(4):
        pen.forward(32)
        pen.left(90)
    screen.update()
    assert pen.distance(0, 0) < 1e-8
    assert any(canvas.type(item) == "line" and len(canvas.coords(item)) >= 8
               for item in canvas.find_all())
    assert root.tk.call("package", "present", "Tk") == "9.0.5"
    print("Tk 9.0.5 drew a square")
finally:
    root.destroy()
"""

IMPORT = """
import os, sys
from pathlib import Path
from importlib.util import find_spec

assert sys.flags.isolated and find_spec("xylocalcheck") is None
sys.path.append(os.environ["XY_LIGHT_PACKAGES"])
import xylocalcheck
assert Path(xylocalcheck.__file__).parent == Path(os.environ["XY_LIGHT_PACKAGES"])
assert xylocalcheck.answer == 42
print("Imported the library from the isolated profile")
"""


def make_wheel(folder):
    wheel = folder / "xylocalcheck-1.0-py3-none-any.whl"
    info = "xylocalcheck-1.0.dist-info"
    files = {
        "xylocalcheck.py": "answer = 42\n",
        f"{info}/METADATA": "Metadata-Version: 2.1\nName: xylocalcheck\nVersion: 1.0\n",
        f"{info}/WHEEL": "Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
    }
    with ZipFile(wheel, "w") as archive:
        for name, body in files.items():
            archive.writestr(name, body)
        archive.writestr(f"{info}/RECORD",
                         "".join(path + ",,\n" for path in files) + f"{info}/RECORD,,\n")
    return wheel


def exercise(stage, user):
    python = stage / "resources/app/school/python/python.exe"
    packages = user / "packages"
    wheel = make_wheel(user)
    env = {k: os.environ[k] for k in ("SystemRoot", "windir", "ComSpec", "PATHEXT") if k in os.environ}
    env.update(
        USERPROFILE=str(user), APPDATA=str(user / "appdata"), LOCALAPPDATA=str(user / "localappdata"),
        TMP=str(user), TEMP=str(user), PATH=str(Path(os.environ["SystemRoot"]) / "System32"),
        XY_LIGHT_PACKAGES=str(packages), PIP_CONFIG_FILE=os.devnull,
    )

    def run(*args):
        subprocess.run(
            [python, "-I", "-B", "-X", "utf8", *args], env=env, cwd=user, check=True, timeout=35,
        )

    run("-c", DRAW)
    run("-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--no-input",
        "--only-binary=:all:", "--no-compile", "--no-warn-script-location", "--no-index",
        "--no-cache-dir", "--target", packages, "--upgrade", wheel)
    run("-c", IMPORT)
    other = user / "other"
    other.mkdir()
    env["XY_LIGHT_PACKAGES"] = str(other)
    run("-c", 'import os, sys, importlib.util; sys.path.append(os.environ["XY_LIGHT_PACKAGES"]); '
              'assert importlib.util.find_spec("xylocalcheck") is None')
    print("No package leaked to the next profile")


if __name__ == "__main__":
    if sys.platform != "win32":
        raise SystemExit("This check requires Windows.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("--scratch", type=Path)
    parser.add_argument("--require-standard", action="store_true")
    args = parser.parse_args()
    elevated = bool(ctypes.windll.shell32.IsUserAnAdmin())
    print("Administrative access:", elevated, flush=True)
    if args.require_standard and elevated:
        raise SystemExit("Start this check without administrative privileges.")
    with TemporaryDirectory(prefix="Ученик 7А & класс ", dir=args.scratch) as profile:
        exercise(args.stage.resolve(), Path(profile).resolve())
