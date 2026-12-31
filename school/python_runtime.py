"""Bundle the CPython 3.14.11 Windows x64 Tk runtime and isolated pip.

The two Python Software Foundation MSIs are read as archives. The build never
runs their installers. No registry entries, system Python or user site required.
"""
from hashlib import sha256
from pathlib import Path
import os
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import urlretrieve
from zipfile import ZipFile, ZipInfo


CACHE = Path(__file__).resolve().parents[1] / "tmp" / "runtime-cache"
SOURCE = "https://www.python.org/ftp/python/3.14.11/amd64/"
# Verified against the PSF-signed MSI files for this exact embedded runtime.
ARCHIVES = {
    "tcltk": "43dfb016abb21ba6882098159152cf09d7a6cf5039126fc39384b262f71d6cfe",
    "lib": "e29ed8f7c3b090fc8f59b7858ccc2e489693e52c286daf26552534ad57d71e75",
}
EMBEDDED_ZIP = "d0290f279047beb72b5fa10df41d20c7ea375bf0028bdd19454def713f9a2fd9"
PIP_MEMBER = "Lib_ensurepip__bundled_pip_26.3_py3_none_any.whl"
PIP_WHEEL = "pip-26.3-py3-none-any.whl"


def fetch(package, work):
    archive = CACHE / (package + ".msi")
    source = archive
    if not archive.exists():
        source = work / archive.name
        urlretrieve(SOURCE + archive.name, source)
    if sha256(source.read_bytes()).hexdigest() != ARCHIVES[package]:
        raise ValueError(f"Incorrect SHA-256 for {archive.name}")
    if source != archive:
        source.replace(archive)
    return archive


def cabinet(path, dest):
    """Read the embedded CAB as data. Never run or register an installer."""
    from ctypes import byref, c_uint, create_string_buffer, WinDLL
    from contextlib import ExitStack
    msi = WinDLL("msi.dll", winmode=0x800)

    def checked(status):
        if status:
            raise OSError(status, f"Could not read {path.name}")

    with ExitStack() as stack:
        def opened(function, *args):
            handle = c_uint()
            checked(function(*args, byref(handle)))
            stack.callback(msi.MsiCloseHandle, handle)
            return handle

        db = opened(msi.MsiOpenDatabaseW, str(path.resolve()), None)
        view = opened(msi.MsiDatabaseOpenViewW, db,
                      "SELECT `Data` FROM `_Streams` WHERE `Name`='cab1.cab'")
        checked(msi.MsiViewExecute(view, 0))
        record = opened(msi.MsiViewFetch, view)
        buf = create_string_buffer(256 * 1024)
        with dest.open("wb") as stream:
            while True:
                count = c_uint(len(buf))
                checked(msi.MsiRecordReadStream(record, 1, buf, byref(count)))
                if not count.value:
                    break
                stream.write(buf[:count.value])


def unpack(package, work, mask):
    folder = work / package
    folder.mkdir()
    cab = folder.with_suffix(".cab")
    cabinet(fetch(package, work), cab)
    expand = Path(os.environ["SystemRoot"]) / "System32/expand.exe"
    subprocess.run([expand, cab, "-F:" + mask, folder], stdout=subprocess.DEVNULL, check=True)
    return folder


def prepare(stage):
    """Add the matching offline runtime to a clean or refreshed Light stage."""
    target = Path(stage).resolve() / "resources/app/school/python"
    if sha256((target / "python314.zip").read_bytes()).hexdigest() != EMBEDDED_ZIP:
        raise ValueError("This overlay expects CPython 3.14.11 embedded for Windows x64")
    if not (target / "libtommath.dll").is_file():
        raise ValueError("The embedded runtime is missing libtommath.dll")

    CACHE.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(prefix="expand-", dir=CACHE) as scratch:
        # Tcl/Tk 9 embeds the Tcl scripts, encodings and themes inside its DLLs.
        # Avoid shipping the duplicate ZIP files, SDK, IDLE, tests and demos.
        tk = unpack("tcltk", Path(scratch), "*")
        for file in ("_tkinter.pyd", "tcl90.dll", "tcl9tk90.dll", "zlib1.dll"):
            shutil.copyfile(tk / file, target / file)
        (target / "tkinter").mkdir(exist_ok=True)
        for file in tk.glob("Lib_tkinter_*.py"):
            shutil.copyfile(file, target / "tkinter" / file.name.removeprefix("Lib_tkinter_"))
        shutil.copyfile(tk / "Lib_turtle.py", target / "turtle.py")
        for dll, member, name in (("tcl90.dll", "tcl_library/license.terms", "Tcl"),
                                  ("tcl9tk90.dll", "tk_library/license.terms", "Tk")):
            with ZipFile(tk / dll) as archive:
                (target / f"{name}-LICENSE.txt").write_bytes(archive.read(member))

        # Keep ensurepip's wheel intact, including all vendored licenses. The
        # launcher adds a separate user library directory only for student code.
        wheel = unpack("lib", Path(scratch), PIP_MEMBER) / PIP_MEMBER
        with ZipFile(wheel) as archive:
            license_text = archive.read("pip-26.3.dist-info/licenses/LICENSE.txt")
            (target / "pip-LICENSE.txt").write_bytes(license_text)
        shutil.copyfile(wheel, target / PIP_WHEEL)
    configure_shell(target)
    print("Bundled Turtle, Tk 9.0.5 and pip 26.3", flush=True)


def configure_shell(target):
    # Import the hook from a read-only archive so the first interactive
    # Python invocation never writes __pycache__ in the application folder.
    with ZipFile(target / "shell.zip", "w") as archive:
        archive.writestr(ZipInfo("sitecustomize.py"), Path(__file__).with_name("shell_paths.py").read_bytes())
    (target / "python314._pth").write_text(
        f"python314.zip\n.\n{PIP_WHEEL}\nshell.zip\nimport site\n", encoding="ascii", newline="\r\n"
    )
