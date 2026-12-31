"""Package the host C++17 toolchain without cross compilers, LLDB or a second Python."""
from pathlib import Path
from zipfile import ZipFile
from light_modules import keep_cpp

BINS = set("""
g++.exe clang++.exe clang.exe clang-23.exe clang-target-wrapper.exe
ld.lld.exe libclang-cpp.dll libLLVM-23.dll libc++.dll libunwind.dll
libwinpthread-1.dll libffi-8.dll libomp.dll mingw32-common.cfg
x86_64-w64-windows-gnu.cfg x86_64-pc-windows-gnu.cfg
clang-format.exe
""".split())


def included(name):
    if name.startswith("bin/"):
        return name[4:] in BINS
    if name.startswith("lib/clang/23/lib/"):
        return name.endswith("builtins-x86_64.a")
    return name == "LICENSE.TXT" or name.startswith((
        "include/", "x86_64-w64-mingw32/", "lib/clang/23/include/"))


def install_cpp(archive: Path, destination: Path):
    with ZipFile(archive) as source:
        for info in source.infolist():
            if info.is_dir():
                continue
            prefix, name = info.filename.split("/", 1)
            if prefix != archive.stem:
                raise ValueError(f"Unknown distribution {prefix}")
            if included(name) and keep_cpp(name):
                target = destination / name
                if not target.resolve().is_relative_to(destination.resolve()):
                    raise ValueError(name)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read(info))
