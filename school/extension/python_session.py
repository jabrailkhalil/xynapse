"""Isolated Python console and source-level stepping for Xynapse Light."""

import code
import itertools
import json
import os
from pathlib import Path
import runpy
import sys
import traceback
import types


def preview(value, depth=0):
    """Preview bounded built-in values without calling student repr/iter hooks."""
    kind = type(value)
    if value is None or kind is bool or kind is float or kind is complex:
        return repr(value)
    if kind is int:
        return repr(value) if value.bit_length() < 256 else "⟨большое число⟩"
    if kind is str or kind is bytes:
        return repr(value[:40]) + ("…" if len(value) > 40 else "")
    if kind is list or kind is tuple or kind is dict or kind is set:
        if depth:
            return f"⟨{kind.__name__}, {len(value)}⟩"
        if kind is dict:
            parts = [preview(k, 1) + ": " + preview(v, 1) for k, v in itertools.islice(value.items(), 4)]
        else:
            parts = [preview(v, 1) for v in itertools.islice(value, 4)]
        if len(value) > 4:
            parts.append("…")
        if kind is tuple:
            return "(" + ", ".join(parts) + ("," if len(value) == 1 else "") + ")"
        if kind is list:
            return "[" + ", ".join(parts) + "]"
        return "{" + ", ".join(parts) + "}" if parts or kind is dict else "set()"
    return "⟨объект⟩"


def snapshot(namespace):
    """Read only the current frame. No expressions are evaluated by the debugger."""
    values = []
    try:
        for name, value in namespace.items():
            if type(name) is not str or name.startswith("__") or not name.isidentifier():
                continue
            if type(value) is types.ModuleType or type(value) is types.FunctionType or type(value) is type:
                continue
            text = preview(value)
            values.append(name[:40] + " = " + (text if len(text) <= 68 else text[:67] + "…"))
            if len(values) == 20:
                break
    except RuntimeError:
        # A separate thread can mutate a dict while it is being inspected.
        pass
    return values


def debug(source, namespace, send, keyboard):
    filename = str(source)
    program = compile(source.read_bytes(), filename, "exec", dont_inherit=True)

    def trace(frame, event, arg):
        if frame.f_code.co_filename != filename:
            return None
        if event == "line" and frame.f_lineno > 0:
            send("pause", line=frame.f_lineno, values=snapshot(frame.f_locals))
            action = keyboard.readline()
            if not action:
                raise KeyboardInterrupt
            if action.strip() == "continue":
                sys.settrace(None)
                return None
        return trace

    sys.settrace(trace)
    try:
        exec(program, namespace)
    finally:
        sys.settrace(None)
        send("end", values=snapshot(namespace))


def console(namespace, send):
    # The isolated Windows distribution deliberately omits site initialization.
    def leave(status=None):
        raise SystemExit(status)

    namespace["quit"] = namespace["exit"] = leave
    interpreter = code.InteractiveConsole(namespace)
    more = False
    while True:
        send("prompt", values=snapshot(namespace), more=more)
        try:
            line = input("... " if more else ">>> ")
        except EOFError:
            return
        more = interpreter.push(line)


def main():
    mode, location, *options = sys.argv[1:]
    if mode not in {"debug", "repl"}:
        raise ValueError("Неизвестный режим Python.")
    # Keep events out of student stdout/stderr. Native subprocesses inherit only
    # the redirected text streams, never the private event descriptor.
    channel = os.fdopen(os.dup(2), "w", encoding="ascii", newline="\n")
    os.dup2(1, 2)

    def send(kind, **fields):
        channel.write(json.dumps({"type": kind, **fields}, ensure_ascii=True) + "\n")
        channel.flush()

    if os.name == "nt":
        runpy.run_path(str(Path(__file__).with_name("school_runner.py")))["prepare_console"]()

    target = Path(location).absolute()
    folder = target.parent if mode == "debug" else target
    packages = os.environ.pop("XY_LIGHT_PACKAGES", "")
    if os.path.isabs(packages) and os.path.isdir(packages):
        sys.path.append(packages)  # Do not evaluate .pth files.
    os.chdir(folder)
    sys.path.insert(0, str(folder))
    module = types.ModuleType("__main__")
    sys.modules["__main__"] = module
    if mode == "debug":
        module.__file__ = str(target)
        sys.argv = [str(target)]
        if options == ["--control-pipe"]:
            # The editor supplies fd 3 for step/continue. Keep every line of
            # stdin available to input(), including multi-line pastes.
            os.set_inheritable(3, False)
            with os.fdopen(3, "r", encoding="ascii") as control:
                debug(target, vars(module), send, control)
        else:
            debug(target, vars(module), send, sys.stdin)
    else:
        sys.argv = [""]
        console(vars(module), send)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit(130)
    except Exception as error:
        tb = error.__traceback__
        while tb and tb.tb_frame.f_code.co_filename == __file__:
            tb = tb.tb_next
        traceback.print_exception(type(error), error, tb)
        raise SystemExit(1)
