"""Run in the installed Debian package as a standard user, optionally via xvfb-run."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile


def make_wheel(folder, version="1.0", answer=42):
    wheel = folder / f"xycheck-{version}-py3-none-any.whl"
    info = f"xycheck-{version}.dist-info/"
    files = {
        "xycheck.py": f"answer = {answer}\n",
        info + "METADATA": f"Metadata-Version: 2.1\nName: xycheck\nVersion: {version}\n",
        info + "WHEEL": "Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
    }
    records = []
    for path, text in files.items():
        data = text.encode("utf-8")
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")
        records.append(f"{path},sha256={digest},{len(data)}\n")
    files[info + "RECORD"] = "".join(records) + info + "RECORD,,\n"
    with ZipFile(wheel, "w") as archive:
        for item, text in files.items():
            archive.writestr(item, text)
    return wheel


def run_tests(app):
    if os.getuid() == 0:
        raise RuntimeError("Run as a standard Linux user")
    if os.access(app, os.W_OK):
        raise RuntimeError("School installation must be read-only for the test user")
    engine = app / "xynapse-light"
    editor = app / "resources/app"
    ext = editor / "extensions/xynapse-school"
    python = ["/usr/bin/python3", "-I", "-B", "-X", "utf8", "-u"]
    node = {**os.environ, "ELECTRON_RUN_AS_NODE": "1"}
    modules = """
const assert = require('node:assert/strict');
for (const name of ['@vscode/spdlog', '@vscode/sqlite3', 'node-pty', 'native-is-elevated',
    'native-keymap', 'native-watchdog', '@vscode/watcher', 'kerberos', '@vscode/policy-watcher']) {
  require(name);
}
const rg = require('@vscode/ripgrep').rgPath;
assert.match(require('child_process').execFileSync(rg, ['--version'], {encoding: 'utf8'}), /^ripgrep /);
const term = require('node-pty').spawn('/usr/bin/python3', ['-c', 'print(424242)'], {cwd: '/tmp'});
let result = '';
term.onData(text => { result += text; });
term.onExit(({exitCode}) => {
  assert.equal(exitCode, 0);
  assert.match(result, /424242/);
  console.log('OK native libraries, ripgrep and PTY');
});
"""
    subprocess.run([engine, "-e", modules], env=node, cwd=editor, check=True, timeout=40)
    with tempfile.TemporaryDirectory(prefix="Класс 7 А & ") as tmp:
        folder = Path(tmp)
        local = folder / "packages" / "linux-x64"
        wheel = make_wheel(folder, answer=17)
        installer = """
const {install} = require('./packages.js');
const token = {isCancellationRequested: false, onCancellationRequested() {return {dispose(){}};}};
install('/usr/bin/python3',process.argv[1],process.argv[2],true,token)
  .then(result=>{if(!result) process.exitCode = 1;})
  .catch(error=>{console.error(error);process.exitCode = 1;});
"""
        def install(archive, success=True):
            cmd = [engine, "-e", installer, archive, local]
            result = subprocess.run(cmd, cwd=ext, env=node, timeout=90, capture_output=True, text=True)
            assert (result.returncode == 0) == success, result.stderr
            assert not list(local.parent.glob(".wheel-*"))
            assert not (local.parent / ".linux-x64.previous").exists()

        install(wheel)
        assert (local / "xycheck.py").read_text() == "answer = 17\n"
        (local / "keep.py").write_text("intact = True\n")
        newer = make_wheel(folder, version="2.0")
        install(newer)
        install(newer)
        broken = folder / "xycheck-3.0-py3-none-any.whl"
        broken.write_bytes(b"corrupt")
        install(broken, success=False)
        assert (local / "xycheck.py").read_text() == "answer = 42\n"
        assert (local / "keep.py").read_text() == "intact = True\n"
        if (ext / "publish_packages.py").is_file():
            assert [d.name for d in local.glob("*.dist-info")] == ["xycheck-2.0.dist-info"]
        print("OK isolated wheel install, upgrade, reinstall and recovery from corrupt wheel")
        # Exercise the installed shell provider with a real unprivileged PTY.
        shell = r"""
const assert = require('node:assert/strict');
const pty = require('node-pty');
const {createShell} = require('./extensions/xynapse-school/terminal.js');
const cwd = process.argv[1];
let instance, count = 0, closed, received = '';
const window = {
  onDidCloseTerminal(cb) { closed = cb; },
  createTerminal(opts) {
    count++;
    assert.equal(opts.cwd, cwd);
    assert.equal(opts.env.PIP_TARGET, cwd + '/packages/linux-x64');
    assert.equal(opts.env.PYTHONPATH, opts.env.PIP_TARGET);
    assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined);
    const proc = pty.spawn(opts.shellPath, opts.shellArgs, {cwd, env:opts.env});
    const tab = {show() {}};
    proc.onData(chunk => { received += chunk; });
    proc.onExit(({exitCode}) => {
      closed(tab);
      assert.equal(exitCode, 0, received);
      assert.ok(received.includes('SHELL_OK 42 ' + process.getuid()), received);
      assert.match(received, /\/usr\/bin\/g\+\+/, received);
      console.log('OK Bash in the project directory, profile imports and g++');
    });
    instance = proc;
    return tab;
  }
};
const api = {window, workspace:{isTrusted:true}, env:{}, ThemeIcon:class {}, TerminalLocation:{Panel:1}};
const ctx = {subscriptions:[], globalStorageUri:{scheme:'file', fsPath:cwd}};
const show = createShell(api, ctx, {terminalFolder:async()=>cwd});
(async () => {
  await Promise.all([show(), show()]);
  await show();
  assert.equal(count,1);
  instance.write('python3 -c "import os, xycheck; print(\'SHELL_OK\', xycheck.answer, os.getuid())"\r');
  instance.write('command -v g++\rexit\r');
})().catch(err=>{console.error(err);process.exit(1);});
"""
        subprocess.run([engine, "-e", shell, folder], cwd=editor, env=node, check=True, timeout=30)
        env = {**os.environ, "XY_LIGHT_PACKAGES": str(local), "XY_LIGHT_NODE": str(engine)}
        checks = [
            ("main.py", "import xycheck\nprint(input(), int(input()) + xycheck.answer)", "Ученик 63"),
            ("main.js", "console.log('JS', require('node:fs').readFileSync(0,'utf8').trim())", "JS Ученик\n21"),
            ("main.ts", "const n: number = 42; console.log('TS',n)", "TS 42"),
            ("query.sql", "SELECT 6 * 7 AS answer;", "42"),
            ("имя.kum", 'алг\nнач\n  лит имя\n  цел n\n  ввод имя\n  ввод n\n  вывод имя, " ", n * 2, нс\nкон\n', "Ученик 42"),
            ("программа.cpp", '#include <iostream>\nint main(){std::string s; int n; std::cin>>s>>n; std::cout<<s<<" "<<n*2;}', "Ученик 42"),
            ("square.py", "import turtle\nturtle.tracer(False)\nfor i in range(4):\n turtle.forward(28)\n turtle.left(90)\nturtle.update()\nassert abs(turtle.pos())<0.01\nturtle.bye()\nprint('TK_OK')", "TK_OK"),
        ]
        errors = [
            ("broken.py", "print(", "SyntaxError"),
            ("broken.js", "throw Error('test_js')", "test_js"),
            ("broken.ts", "throw Error('test_ts')", "test_ts"),
            ("broken.sql", "SELECT 1;\nSELECT * FROM missing;", "Ошибка SQL"),
            ("broken.kum", "алг\nнач\n  вывод 1 / 0\nкон\n", "Строка 3. Деление на ноль."),
            ("broken.cpp", "int main() {", "Ошибка компиляции."),
        ]
        for name, source, expected in checks + errors:
            file = folder / name
            file.write_text(source, encoding="utf-8")
            execution = {**env, "XY_LIGHT_SOURCE": str(file)}
            if file.suffix == ".cpp":
                build = folder / "build"
                build.mkdir()
                execution.update(XY_LIGHT_CPP="/usr/bin/g++", XY_LIGHT_BUILD=str(build))
            result = subprocess.run([*python, ext / "school_runner.py"], input="Ученик\n21\n", capture_output=True,
                                    text=True, cwd=ext, timeout=40, env=execution)
            failed = name.startswith("broken.")
            assert (result.returncode != 0) == failed and expected in result.stdout + result.stderr, (
                name, result.stdout, result.stderr)
            assert file.read_text(encoding="utf-8") == source
            if file.suffix == ".cpp":
                assert not build.exists()
            print("OK", name)
        file = folder / "debug.py"
        file.write_text("total = 0\nfor n in range(1, 4):\n    total += n\nprint(total)\n", encoding="utf-8")
        for mode, target, keys in [("debug", file, "step\n" * 20), ("repl", folder, "import xycheck\na=xycheck.answer\na+1\nexit()\n")]:
            result = subprocess.run([*python, ext / "python_session.py", mode, target], env=env, input=keys,
                                    capture_output=True, text=True, cwd=ext, timeout=30)
            assert result.returncode == 0, (mode, result.stdout, result.stderr)
            events = [json.loads(row) for row in result.stderr.splitlines()]
            if mode == "debug":
                assert result.stdout.strip() == "6", result.stdout
                assert any("total = 3" in row["values"] and "n = 2" in row["values"] for row in events), events
                assert events[-1]["type"] == "end" and "total = 6" in events[-1]["values"]
            else:
                assert "43" in result.stdout and any("a = 42" in row["values"] for row in events)
            print("OK", mode, "and variables")
        if "--control-pipe" in (ext / "python_session.py").read_text():
            file.write_text('name = input()\nn = int(input())\nprint(name, n * 2)\n', encoding="utf-8")
            # Use Electron's real Node child_process implementation, including
            # the extra descriptor used by the IDE to separate stepping from stdin.
            pipe = r"""
const assert = require('node:assert/strict');
const child = require('node:child_process').spawn('/usr/bin/python3',
  ['-I','-B','-X','utf8','-u','python_session.py','debug',process.argv[1],'--control-pipe'],
  {stdio:['pipe','pipe','pipe','pipe']});
let text = '', events = '';
child.stdout.setEncoding('utf8').on('data', data => {text += data;});
child.stderr.setEncoding('utf8').on('data', data => {events += data;});
child.stdin.end('Ученик\n21\n');
child.stdio[3].end('step\nstep\ncontinue\n');
child.on('close', code => {
  assert.equal(code, 0, text + events);
  assert.equal(text.trim(), 'Ученик 42');
  const rows = events.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.type), ['pause','pause','pause','end']);
  assert.ok(rows.at(-1).values.includes('n = 21'));
  console.log('OK input() and debug controls use independent streams');
});
"""
            subprocess.run([engine, "-e", pipe, file], cwd=ext, check=True, env=node, timeout=30)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--root", type=Path, default=Path("/opt/xynapse-light"))
    run_tests(cli.parse_args().root)
