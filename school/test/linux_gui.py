"""Offline graphical regression for the disposable Debian guest in linux_vm.sh."""
from contextlib import contextmanager, suppress
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import tempfile
import time
import urllib.request

import websocket

SIMPLE_DIALOG = os.environ.get("XY_TEST_SIMPLE_DIALOG") == "1"


def wait_for(probe, description, timeout=40):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if value := probe():
            return value
        time.sleep(0.35)
    raise TimeoutError(description)


def connect(profile, proc):
    def endpoint():
        if proc.poll() is not None:
            raise RuntimeError(f"Launcher exited with code {proc.returncode}")
        with suppress(OSError, IndexError, ValueError):
            port = int((profile / "DevToolsActivePort").read_text().splitlines()[0])
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=4) as response:
                for target in json.load(response):
                    if "workbench.html" in target.get("url", ""):
                        return target["webSocketDebuggerUrl"]

    url = wait_for(endpoint, "workbench endpoint", timeout=125)
    return websocket.create_connection(url, timeout=35, suppress_origin=True)


class Window:
    def __init__(self, ws):
        self.ws = ws
        self.sequence = 0

    def call(self, method, **params):
        self.sequence += 1
        self.ws.send(json.dumps(dict(id=self.sequence, method=method, params=params)))
        while True:
            result = json.loads(self.ws.recv())
            if result.get("id") == self.sequence:
                if "error" in result:
                    raise RuntimeError(result["error"])
                return result["result"]

    def read(self, expression):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True)
        if "exceptionDetails" in result:
            raise RuntimeError(result["exceptionDetails"])
        return result["result"].get("value")

    def key(self, code, number, modifiers=0, key=None):
        for action in ("keyDown", "keyUp"):
            self.call("Input.dispatchKeyEvent", type=action, code=code, key=key or code,
                      windowsVirtualKeyCode=number, modifiers=modifiers,
                      text="\r" if action == "keyDown" and code == "Enter" else "")

    def click(self, selector, label=""):
        expr = f"""(() => {{
          const el = Array.from(document.querySelectorAll({json.dumps(selector)}))
            .find(e => e.offsetWidth && e.offsetHeight && e.innerText.includes({json.dumps(label)}));
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2];
        }})()"""
        x, y = wait_for(lambda: self.read(expr), label or selector, timeout=90)
        for event in ("mouseMoved", "mousePressed", "mouseReleased"):
            self.call("Input.dispatchMouseEvent", type=event, x=x, y=y, button="left", clickCount=1)

    def choose(self, label):
        self.click('.editor-actions [aria-label="Параметры запуска"]')
        time.sleep(0.8)
        self.click(".monaco-menu .action-item", label)

    def rows(self):
        return self.read(r"""Array.from(document.querySelectorAll('.xterm-rows>div'))
          .filter(e=>e.offsetHeight).map(e=>e.textContent).join('\n').replaceAll('\u00a0',' ')""")

    def expect(self, value):
        wait_for(lambda: value in self.rows(), value)
        print("OK", value)

    def enter(self, text):
        self.click(".xterm")
        self.call("Input.insertText", text=text)
        self.key("Enter", 13)


def check_renderer_sandbox(profile):
    port, path = (profile / "DevToolsActivePort").read_text().splitlines()[:2]
    ws = websocket.create_connection(f"ws://127.0.0.1:{port}{path}", timeout=15, suppress_origin=True)
    try:
        processes = Window(ws).call("SystemInfo.getProcessInfo")["processInfo"]
    finally:
        ws.close()
    renderers = [p["id"] for p in processes if p["type"].lower() == "renderer"]
    print("Renderer PIDs", renderers)
    assert renderers, "No active Chromium renderer"
    for pid in renderers:
        status = Path(f"/proc/{pid}/status").read_text()
        fields = dict(row.split(":", 1) for row in status.splitlines() if ":" in row)
        assert fields["Seccomp"].strip() == "2" and fields["NoNewPrivs"].strip() == "1", status
    print("OK renderer seccomp and no_new_privs")


def exercise(ui, program, wheel):
    ui.click(".part.statusbar .statusbar-item", "Терминал")
    ui.expect("$")
    ui.enter('export XY_WORD=classroom; echo "$PWD"')
    ui.expect(str(program.parent))
    ui.enter('python3 -c "import os; print(6*7, os.getuid())"; command -v g++')
    ui.expect(f"42 {os.getuid()}")
    ui.expect("/usr/bin/g++")
    ui.enter('python3 -c "import locale,os; print(os.getenv(\'LANG\'), locale.format_string(\'%.1f\',1.5))"')
    ui.expect("C.UTF-8 1.5")
    ui.enter(f"python3 -m pip install --no-index {wheel}")
    ui.expect("Successfully installed xycheck-1.0")
    assert list(Path.home().rglob("linux-x64/xycheck-1.0.dist-info"))
    ui.enter('python3 -c "import xycheck; print(xycheck.answer * 13)"')
    ui.expect("546")
    ui.click('.editor-actions [aria-label*="Запустить программу"]')
    ui.expect("Введите число")
    ui.choose("Открыть терминал")
    ui.expect("/usr/bin/g++")
    ui.enter("echo restored_$XY_WORD")
    ui.expect("restored_classroom")
    ui.choose("Показать результат")
    ui.expect("Введите число")
    ui.enter("33")
    ui.expect("Ответ 42 75")
    ui.click('.editor-actions [aria-label*="Остановить программу"]')
    time.sleep(1)
    ui.click(".part.editor .monaco-editor")
    ui.key("Backquote", 192, 2, chr(96))
    ui.expect("restored_classroom")
    ui.enter("exit")
    wait_for(lambda: not ui.rows().strip(), "shell exit")
    ui.click(".part.editor .monaco-editor")
    ui.key("Backquote", 192, 2, chr(96))
    ui.expect("$")
    ui.enter('test -z "$XY_WORD" && echo $((123*456))')
    ui.expect("56088")
    ui.enter("exit")
    wait_for(lambda: not ui.rows().strip(), "fresh shell exit")


def check_local_picker(ui, wheel, profile):
    ui.read("""(() => {
        window.testMessages = new Set();
        const observer = new MutationObserver(() => {
          for (const n of document.querySelectorAll('.notification-list-item-message,.notifications-list-container,.notification-toast'))
            if (n.innerText) window.testMessages.add(n.innerText);
        });
        observer.observe(document.body, {subtree:true, childList:true});
    })()""")
    ui.choose("Установить библиотеку")
    wait_for(lambda: ui.read("document.body.innerText.includes('Из файла .whl')"), "offline picker")
    ui.click(".quick-input-list .monaco-list-row", "Из файла .whl")
    if SIMPLE_DIALOG:
        field = "document.querySelector('.quick-input-widget input')?.value || ''"
        wait_for(lambda: ui.read(field).startswith("/"), "local file address")
        ui.key("KeyA", 65, 2, "a")
        ui.call("Input.insertText", text=str(wheel))
        wait_for(lambda: ui.read(field) == str(wheel), "wheel address")
        time.sleep(1)
        ui.key("Enter", 13)
    else:
        gtk_file(wheel)
        ui.call("Page.bringToFront")
    try:
        wait_for(lambda: list(profile.rglob("linux-x64/xycheck-2.0.dist-info")), "offline wheel install", timeout=55)
    finally:
        print("Picker status", ui.read("Array.from(window.testMessages).slice(-8)"))
    print("OK local wheel install in student profile")
    ui.click(".part.statusbar .statusbar-item", "Терминал")
    ui.expect("$")
    ui.enter('python3 -c "import xycheck; print(xycheck.answer * 13)"')
    ui.expect("611")


@contextmanager
def clipboard(source):
    # Own the X11 clipboard inside this disposable guest. Keep Tk processing
    # selection requests until the editor has received the complete program.
    helper = """import sys, tkinter
root = tkinter.Tk()
root.withdraw()
root.clipboard_clear()
root.clipboard_append(sys.argv[1])
root.update()
print("ready", flush=True)
root.mainloop()
"""
    with subprocess.Popen(["python3", "-I", "-B", "-c", helper, source],
                          stdout=subprocess.PIPE, text=True) as owner:
        try:
            assert owner.stdout.readline().strip() == "ready"
            yield
        finally:
            owner.terminate()
            owner.wait(timeout=5)


def check_kumir(ui):
    ui.enter("exit")
    wait_for(lambda: not ui.rows().strip(), "close the shell")
    ui.click(".editor-actions select.monaco-select-box")
    time.sleep(1)
    ui.click(".monaco-select-box-dropdown-container .monaco-list-row", "КуМир")
    # The dropdown changes before the extension has finished creating a new
    # untitled document. Wait for the active editor to switch as well.
    wait_for(lambda: ui.read("""document.getElementById('status.editor.mode')
      ?.innerText.includes('КуМир') && document.querySelector('.part.editor .tab.active')
      ?.innerText.includes('Черновик')"""), "Kumir draft activated")
    time.sleep(1.0)
    ui.click(".part.editor .monaco-editor .view-lines")
    wait_for(lambda: ui.read("!!document.activeElement.closest('.part.editor .monaco-editor')"),
             "Monaco text input focus")
    time.sleep(0.5)
    ui.call("Input.insertText", text='алг Проверка\nнач\nвывод "Квадрат ", 7 * 7, нс\nкон')
    wait_for(lambda: ui.read("document.body.innerText.includes('Квадрат')"), "Kumir draft")
    ui.click('.editor-actions [aria-label*="Запустить программу"]')
    ui.expect("Квадрат 49")
    ui.expect("Программа выполнена.")
    print("OK Kumir from the language selector on a student desktop")
    ui.enter("")
    wait_for(lambda: not ui.rows().strip(), "close result")
    ui.click(".part.editor .monaco-editor .view-lines")
    wait_for(lambda: ui.read("!!document.activeElement.closest('.part.editor .monaco-editor')"),
             "focus for Robot program")
    # Replace the selected text with a normal X11 paste, as a student would.
    wait_for(lambda: ui.read("""!!document.querySelector('.part.editor .tab.active')
       ?.innerText.includes('.kum')"""), "first program saved")
    ui.key("KeyA", 65, 2, "a")
    wait_for(lambda: ui.read("""document.querySelectorAll(
       '.part.editor .monaco-editor .selected-text').length > 0"""), "selected previous program")
    print("OK selected the saved text in the Kumir editor")
    robot = (
        'использовать Робот\nалг Путь\nнач\nнц пока справа свободно\nвправо\n'
        'закрасить\nкц\nесли клетка закрашена то\nвывод "Готово 123", нс\nвсе\nкон')
    with clipboard(robot):
        subprocess.run(["xdotool", "key", "ctrl+v"], check=True, timeout=10)
        wait_for(lambda: ui.read("""document.querySelector('.editor-actions select[aria-label="Исполнитель"]')
          ?.selectedOptions[0]?.textContent === 'Робот'"""), "automatic Robot selection")
    print("OK pasted a Robot program from the X11 clipboard")
    ui.click('.editor-actions [aria-label*="Запустить программу"]')
    ui.expect("Готово 123")
    ui.expect("Программа выполнена.")
    wait_for(lambda: ui.read("""!!Array.from(document.querySelectorAll('.tab .label-name'))
             .find(el => el.innerText.includes('Робот'))"""), "Robot view in a separate group")
    print("OK Robot execution and panel in economy mode")
    saved = Path.home() / "Documents/Xynapse Light/main.kum"
    assert saved.read_bytes().startswith(b"\xef\xbb\xbf")
    # Hand over the active program and field to the installed original IDE.
    ui.enter("")
    wait_for(lambda: not ui.rows().strip(), "close Robot result")
    ui.click(".part.editor .monaco-editor .view-lines")
    ui.choose("Открыть в КуМир 2")

    def classic():
        reply = subprocess.run(["xdotool", "search", "--onlyvisible", "--name", "main[.]kum"],
                               stdout=subprocess.PIPE, text=True, timeout=8)
        for wid in reply.stdout.splitlines():
            title = subprocess.check_output(["xdotool", "getwindowname", wid], text=True, timeout=6)
            if "кумир" in title.casefold() and "xynapse" not in title.casefold():
                return wid

    wid = wait_for(classic, "native KuMir 2 with the same file", timeout=80)
    pid = subprocess.check_output(["xdotool", "getwindowpid", wid], timeout=8, text=True).strip()
    args = Path(f"/proc/{pid}/cmdline").read_bytes().decode().strip("\0").split("\0")
    assert Path(args[0]).name == "kumir2-classic" and args[-1] == str(saved), args
    scene = Path(next(s.removeprefix("--field=") for s in args if s.startswith("--field=")))
    assert "10 8" in scene.read_text()
    subprocess.run(["xdotool", "windowactivate", "--sync", wid, "key", "F9"], timeout=16, check=True)
    time.sleep(4)
    assert classic()
    print("OK full KuMir 2 GUI with the active program and field")
    subprocess.run(["xdotool", "key", "alt+F4"], timeout=10, check=True)
    wait_for(lambda: not scene.exists(), "field snapshot released", timeout=35)


def gtk_file(wheel):
    def x11(*args):
        return subprocess.check_output(["xdotool", *args], text=True, timeout=15).strip()

    def windows():
        return x11("search", "--onlyvisible", "--name", ".").splitlines()

    def chooser():
        for win in windows():
            title = x11("getwindowname", win)
            if title in ("Открытие файла", "Open File"):
                return win, title

    modal, title = wait_for(chooser, "GTK file chooser", timeout=30)
    print("File chooser", title)
    assert title == "Открытие файла", title
    time.sleep(2)
    x11("windowactivate", "--sync", modal)
    # Keep the user profile outside the lesson directory. The GTK file filter
    # leaves a single selectable wheel there, with no sibling folders.
    x11("key", "Home")
    time.sleep(1)
    geometry = dict(line.split("=", 1) for line in x11("getwindowgeometry", "--shell", modal).splitlines())
    width, height = int(geometry["WIDTH"]), int(geometry["HEIGHT"])
    print("GTK geometry", width, height)
    for y in (height - 28, 26):
        if modal not in windows():
            break
        x11("mousemove", "--window", modal, str(width - 73), str(y))
        x11("click", "1")
        time.sleep(2)
    print("Active X11 windows", [x11("getwindowname", win) for win in windows()])
    main_window = next(win for win in windows() if "main.py - Xynapse Light" in x11("getwindowname", win))
    x11("windowactivate", "--sync", main_window)


def main(folder):
    assert os.getuid() != 0 and not os.access("/opt/xynapse-light", os.W_OK)
    assert {item.name for item in Path("/sys/class/net").iterdir()} == {"lo"}
    assert os.cpu_count() == 2
    make_wheel = runpy.run_path("/linux_runtime.py")["make_wheel"]
    wheel = make_wheel(Path("/tmp"))
    lesson = folder / "Класс 7 А & Б"
    lesson.mkdir()
    update = make_wheel(Path.home() if SIMPLE_DIALOG else lesson, version="2.0", answer=47)
    profile = folder / "Профиль"
    if SIMPLE_DIALOG:
        (profile / "User").mkdir(parents=True)
        (profile / "User/settings.json").write_text('{"files.simpleDialog.enable":true}')
    program = lesson / "main.py"
    text = 'import xycheck\na = 9\nb = int(input("Введите число: "))\nprint("Ответ", a+b, xycheck.answer+b)\n'
    program.write_text(text)
    log = folder / "app.log"
    with log.open("wb") as stream:
        proc = subprocess.Popen([
            "/usr/bin/xynapse-light", "--remote-debugging-address=127.0.0.1",
            "--remote-debugging-port=0", "--log=trace", f"--user-data-dir={profile}", str(program),
        ], stdout=stream, stderr=subprocess.STDOUT, start_new_session=True)
    ui = None
    try:
        ui = Window(connect(profile, proc))
        exercise(ui, program, wheel)
        check_renderer_sandbox(profile)
        check_local_picker(ui, update, profile)
        check_kumir(ui)
        assert program.read_text() == text
        print("OK original source unchanged")
    except Exception:
        print("Launcher status", proc.poll())
        print(log.read_text(errors="replace")[-3800:])
        for trace in (profile / "logs").rglob("renderer.log"):
            print("Last renderer events", trace.read_text(errors="replace")[-2000:])
        print("Installed test fixtures", list(profile.rglob("xycheck*.dist-info")))
        for path in (profile / "logs").rglob("*.log"):
            if path.name not in {"main.log", "renderer.log", "exthost.log"}:
                continue
            lines = [line[:220] for line in path.read_text(errors="replace").splitlines()
                     if any(token in line.lower() for token in (
                         "xycheck-2.0", "xynapselight.packages", "packages.js", "dialogmainservice"))]
            if lines:
                print(path.name, "\n".join(lines[-8:]))
        if ui:
            with suppress(Exception):
                print(ui.read("document.body.innerText.slice(-1200)"))
                print(ui.rows()[-600:])
        raise
    finally:
        with suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGTERM)
        proc.wait(timeout=12)


if __name__ == "__main__":
    # QEMU discards this whole snapshot at shutdown, after Chromium workers
    # have finished. Removing the live profile races the final cache writes.
    main(Path(tempfile.mkdtemp(prefix="Ученик 7 Б & ", dir=Path.home())))
