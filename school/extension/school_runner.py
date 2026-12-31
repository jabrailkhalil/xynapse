"""Console entry point for the Xynapse Light teaching runtimes."""

import os
import subprocess
import sys
from contextlib import suppress
from pathlib import Path


# Embedded Python's ._pth excludes the lesson folder by design. Add only the
# saved program's folder in the child, never in the IDE's own Python process.
PYTHON_SCRIPT = """\
import os, runpy, sys

def program_error(kind, error, trace):
    # Only skip the initial launcher frames. Keep frames from imports,
    # student functions and any subsequent use of exec() or runpy intact.
    if trace and trace.tb_frame.f_code.co_filename == "<string>":
        trace = trace.tb_next
        while trace and trace.tb_frame.f_globals is vars(runpy):
            trace = trace.tb_next
    sys.__excepthook__(kind, error.with_traceback(trace), trace)

sys.excepthook = program_error
packages = sys.argv.pop(1)
if packages and os.path.isdir(packages):
    sys.path.append(packages)
sys.argv = sys.argv[1:]
sys.path.insert(0, os.getcwd())
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def prepare_console():
    """Close the entire student process tree when the terminal is disposed."""
    import ctypes as ct
    from ctypes import wintypes as win

    class Limits(ct.Structure):
        _fields_ = [
            ("process_time", ct.c_int64), ("job_time", ct.c_int64),
            ("flags", win.DWORD), ("min_ws", ct.c_size_t), ("max_ws", ct.c_size_t),
            ("active", win.DWORD), ("affinity", ct.c_size_t), ("priority", win.DWORD),
            ("scheduling", win.DWORD), ("io_counters", ct.c_uint64 * 6),
            ("memory_limits_and_peaks", ct.c_size_t * 4),
        ]

    kernel = ct.WinDLL("kernel32", use_last_error=True)
    kernel.SetConsoleCP(65001)
    kernel.SetConsoleOutputCP(65001)
    kernel.CreateJobObjectW.restype = kernel.GetCurrentProcess.restype = win.HANDLE
    job = win.HANDLE(kernel.CreateJobObjectW(None, None))
    limits = Limits(flags=0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    current = win.HANDLE(kernel.GetCurrentProcess())
    if not job or not kernel.SetInformationJobObject(job, 9, ct.byref(limits), ct.sizeof(limits)):
        raise ct.WinError(ct.get_last_error())
    if not kernel.AssignProcessToJobObject(job, current):
        raise ct.WinError(ct.get_last_error())
    # The handle is intentionally owned by this process until Windows closes it
    # at exit. Children inherit membership in the job, never the handle.


def console_program(command, file, env, encoding="utf-8"):
    """Bridge the UTF-8 terminal and programs with narrow input and output streams."""
    import codecs
    from threading import Thread

    with subprocess.Popen(
        command, cwd=file.parent, env=env, stdin=subprocess.PIPE,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=0,
    ) as child:
        def output():
            decoder = codecs.getincrementaldecoder(encoding)(errors="replace")
            for chunk in iter(lambda: child.stdout.read(8192), b""):
                sys.stdout.write(decoder.decode(chunk))
            sys.stdout.write(decoder.decode(b"", final=True))

        def keyboard():
            with suppress(OSError, ValueError):
                for line in sys.stdin:
                    if child.poll() is not None:
                        return
                    child.stdin.write(line.encode(encoding, errors="replace"))
                child.stdin.close()

        reader = Thread(target=output, daemon=True)
        sender = Thread(target=keyboard, daemon=True)
        reader.start()
        sender.start()
        try:
            while child.poll() is None:
                # A finite wait lets Python deliver Ctrl+C on Windows.
                with suppress(subprocess.TimeoutExpired):
                    child.wait(timeout=0.15)
            code = child.returncode
        except KeyboardInterrupt:
            child.kill()
            code = 130
        reader.join(timeout=1)
    return code, sender


def utf8_manifest_resource():
    """Make narrow C++ file paths use UTF-8 in this Windows program only."""
    import struct

    xml = b'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>'''

    # LLD accepts a Win32 .res file directly. Its null header is followed by
    # RT_MANIFEST (24), CREATEPROCESS_MANIFEST_RESOURCE_ID (1), then padded XML.
    def header(size, kind, identifier, flags):
        return struct.pack("<IIHHHHIHHII", size, 32, 0xffff, kind, 0xffff, identifier, 0, flags, 0, 0, 0)

    return header(0, 0, 0, 0) + header(len(xml), 24, 1, 0x1030) + xml + b"\0" * (-len(xml) % 4)


def run(file):
    env = {key: value for key, value in os.environ.items() if not key.startswith("XY_LIGHT_")}
    env.pop("ELECTRON_RUN_AS_NODE", None)

    def invoke(*args, cwd=file.parent):
        return subprocess.run(
            args, cwd=cwd, env=env, shell=False,
            stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr,
        ).returncode

    suffix = file.suffix.lower()
    if suffix in (".py", ".sql", ".kum"):
        python = (sys.executable, "-I", "-B", "-X", "utf8", "-u")
        if suffix == ".kum":
            kod = os.environ.get("XY_LIGHT_KUMIR_KOD")
            if kod:
                home = Path(__file__).resolve().parents[2] / "school/kumir2/bin"
                binary = home / ("kumir2-run.exe" if os.name == "nt" else "kumir2-run")
                command = (binary, "-p", kod)
                if os.name == "nt":
                    return console_program(command, file, env, "cp866")
                return invoke(*command), None
            folder = os.environ.get("XY_LIGHT_KUMIR_DIR")
            extra = ("--actors", folder) if folder else ()
            return invoke(*python, Path(__file__).with_name("kumir_runner.py"), file, *extra), None
        if suffix == ".sql":
            return invoke(*python, Path(__file__).with_name("sql_runner.py"), file), None
        return invoke(*python, "-c", PYTHON_SCRIPT, os.environ.get("XY_LIGHT_PACKAGES", ""), file), None

    if suffix in (".js", ".mjs", ".cjs", ".ts"):
        env["ELECTRON_RUN_AS_NODE"] = "1"
        node = os.environ["XY_LIGHT_NODE"]
        # Node dispatches extensions case-sensitively even on Windows. Do not
        # redirect to a different file on case-sensitive directories or shares.
        if os.name == "nt" and file.suffix != suffix:
            normalized = file.with_suffix(suffix)
            if normalized.is_file() and normalized.samefile(file):
                file = normalized
        if os.name == "nt" and sys.stdin.isatty():
            from urllib.parse import quote

            # A Windows pipe stays referenced after readline.close(). Match terminal
            # behaviour without keeping the student's finished program alive.
            preload = (
                'process.stdin.on("pause", () => process.stdin.unref?.())'
                '.on("resume", () => process.stdin.ref?.());'
            )
            bootstrap = "--import=data:text/javascript," + quote(preload)
            return console_program([node, bootstrap, file], file, env)
        return invoke(node, file), None

    if suffix in (".cpp", ".cc", ".cxx"):
        compiler = Path(os.environ["XY_LIGHT_CPP"])
        build = Path(os.environ["XY_LIGHT_BUILD"])
        program = build / ("program.exe" if os.name == "nt" else "program")
        resource = build / "utf8.res" if os.name == "nt" else None
        obj = build / "program.o" if os.name == "nt" and "%" in str(build) else None
        env["PATH"] = str(compiler.parent) + os.pathsep + env.get("PATH", "")
        env["TMP"] = env["TEMP"] = str(build)
        try:
            print("Компиляция C++17…")
            if resource:
                resource.write_bytes(utf8_manifest_resource())
            if obj:
                # LLVM treats '%' in temporary output paths as a placeholder.
                # Relative outputs keep the user's TEMP path out of those names.
                code = invoke(compiler, "-std=c++17", "-c", "-o", obj.name, file, cwd=build)
                if not code:
                    code = invoke(compiler, "-o", program.name, obj.name, resource.name, cwd=build)
            else:
                resources = [resource] if resource else []
                code = invoke(compiler, "-std=c++17", "-o", program, file, *resources)
            if code:
                print("Ошибка компиляции.")
                return code, None
            if os.name == "nt" and sys.stdin.isatty():
                return console_program([program], file, env)
            return invoke(program), None
        finally:
            # On forced terminal shutdown the extension also retries cleanup.
            for artifact in (obj, resource):
                if artifact:
                    with suppress(OSError):
                        artifact.unlink(missing_ok=True)
            with suppress(OSError):
                program.unlink(missing_ok=True)
                build.rmdir()

    raise ValueError("Неизвестный тип файла.")


def main():
    sender = None
    try:
        if os.name == "nt" and sys.stdin.isatty():
            prepare_console()
        file = Path(os.environ["XY_LIGHT_SOURCE"])
        print(f"▶ {file.name}    Ctrl+C — прервать\n")
        code, sender = run(file)
    except KeyboardInterrupt:
        code = 130
    except (OSError, KeyError, ValueError) as error:
        print(f"Ошибка запуска. {error}", file=sys.stderr)
        code = 1

    if code in (130, 0xC000013A):
        print("\nВыполнение прервано.")
    elif code:
        print(f"\nКод завершения — {code}.")
    else:
        print("\nПрограмма выполнена.")

    if sys.stdin.isatty():
        with suppress(EOFError, KeyboardInterrupt):
            print("Enter — закрыть результат.", end="")
            if sender and sender.is_alive():
                sender.join()
            else:
                input()
    return int(bool(code))


if __name__ == "__main__":
    sys.exit(main())
