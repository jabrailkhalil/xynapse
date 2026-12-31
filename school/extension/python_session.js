'use strict';

// One transient terminal per window. Only an explicit start launches Python.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const windows = process.platform === 'win32';
const local = uri => uri?.scheme === 'file' && !uri.authority && path.isAbsolute(uri.fsPath);
const resolve = value => typeof value === 'function' ? value() : value;

function environment(extra) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(SystemRoot|SystemDrive|windir|PATH|PATHEXT|ComSpec|TEMP|TMP|TMPDIR|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|HOME|USER|LANG|LC_ALL|DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR)$/i.test(key)) {
      env[key] = value;
    }
  }
  return Object.assign(env, resolve(extra));
}

function killGroup(child) {
  if (!child?.pid) return;
  if (windows) {
    // The launcher joins a kill-on-close Job before executing student code.
    if (child.exitCode === null && child.signalCode === null) child.kill();
  } else {
    // Only the detached session started below owns this process group.
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') console.warn(error.message); }
  }
}

function createPythonSession(vscode, options = {}) {
  const { window, workspace, commands } = vscode;
  let current;

  function context(key, value) {
    void commands.executeCommand('setContext', 'xynapseLight.' + key, value);
  }

  function paint(s) {
    if (!s.mark) return;
    for (const editor of window.visibleTextEditors) {
      if (editor.document.uri.fsPath !== s.file) continue;
      if (!s.paused || s.line > editor.document.lineCount) {
        editor.setDecorations(s.mark, []);
        continue;
      }
      const range = editor.document.lineAt(s.line - 1).range;
      const after = s.variables && s.values.length ? {
        contentText: '    ' + s.values.join('    ').slice(0, 115),
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
      } : undefined;
      editor.setDecorations(s.mark, [{ range, renderOptions: after ? { after } : {} }]);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  }

  function pause(s, paused) {
    if (s.paused === paused) return;
    s.paused = paused;
    context('paused', paused);
    paint(s);
  }

  function stop(disposeTerminal = true) {
    const s = current;
    if (!s) return false;
    current = undefined;
    clearTimeout(s.timer);
    killGroup(s.child);
    for (const resource of s.resources) resource.dispose();
    if (disposeTerminal) s.terminal?.dispose();
    context('running', false);
    context('pythonSession', '');
    context('paused', false);
    context('variables', false);
    return true;
  }

  function showOutput() { current?.terminal.show(false); }

  function next(command) {
    const s = current;
    const control = s?.child?.stdio[3];
    if (!s?.paused || !control?.writable) return false;
    pause(s, false);
    s.write('\r\n');
    control.write(command + '\n');
    return true;
  }

  function variables() {
    const s = current;
    if (!s) return false;
    s.variables = !s.variables;
    context('variables', s.variables);
    paint(s);
    if (s.variables) {
      s.terminal.show(true);
      s.write('\r\n' + (s.values.join('    ') || 'Переменных пока нет.'));
      if (s.prompt) s.write('\r\n' + s.prompt + s.buffer + s.right + '\b'.repeat([...s.right].length));
    }
    return true;
  }

  function receive(s, event) {
    if (s !== current) return;
    s.flush();
    s.values = event.values;
    if (event.type === 'pause') {
      s.line = event.line;
      pause(s, true);
      s.write('Строка ' + s.line + (s.variables && s.values.length ? '    ' + s.values.join('    ') : ''));
    } else if (event.type === 'prompt') {
      s.prompt = event.more ? '... ' : '>>> ';
    }
  }

  function finish(s, message) {
    if (s !== current || s.finished) return;
    s.flush();
    pause(s, false);
    s.finished = true;
    s.prompt = '';
    s.write('\r\n' + message + '\r\nEnter — закрыть результат.');
  }

  function launch(s) {
    if (s !== current) return;
    if (!workspace.isTrusted) return finish(s, 'Запуск отключён в ограниченном режиме.');
    const args = ['-I', '-B', '-X', 'utf8', '-u', path.join(__dirname, 'python_session.py'), s.mode, s.file];
    // Pasted input belongs to the program. Commands must not share its stdin.
    if (s.mode === 'debug') args.push('--control-pipe');
    const child = s.child = spawn(s.python, args, {
      cwd: __dirname, windowsHide: true, detached: !windows, env: s.env,
      stdio: s.mode === 'debug' ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe',
    });
    child.stdio[3]?.on('error', () => {}); // The program may exit while stepping.
    let pending = '', protocol = '';
    // Events and output arrive on different pipes. A pause can arrive while a
    // previous print is still buffered behind the stdout rate limit.
    let pauseEvent;
    function showPause() {
      if (!pauseEvent || s !== current || s.finished || child.stdout.isPaused()) return;
      receive(s, pauseEvent);
      pauseEvent = undefined;
    }
    s.flush = () => {
      if (!pending) return;
      s.write(pending.replace(/\r?\n/g, '\r\n'));
      pending = '';
    };
    // Bound the pending output if a student accidentally prints in an infinite loop.
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (s !== current) return;
      pending += chunk;
      if (pending.length >= 16384) child.stdout.pause();
      if (!s.timer) s.timer = setTimeout(() => {
        s.timer = undefined;
        if (s !== current) return;
        s.flush();
        child.stdout.resume();
        if (pauseEvent) setImmediate(showPause);
      }, 25);
    });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      if (s !== current) return;
      const rows = (protocol + chunk).split('\n');
      protocol = rows.pop();
      for (const row of rows) {
        let event;
        try { event = JSON.parse(row); }
        catch { s.write(row + '\r\n'); continue; }
        if (!Array.isArray(event?.values)) continue;
        if (event.type === 'pause') {
          pauseEvent = event;
          setImmediate(showPause);
        } else receive(s, event);
      }
    });
    child.stdin.on('error', () => {}); // The program may exit just as Enter is pressed.
    child.once('error', err => finish(s, 'Не удалось запустить Python. ' + err.message));
    child.once('exit', () => { if (!windows && s === current) killGroup(child); });
    child.once('close', code => {
      s.child = undefined;
      if (s !== current) return;
      if (protocol) s.write(protocol);
      finish(s, code === 0 ? (s.mode === 'debug' ? 'Программа выполнена.' : 'Консоль закрыта.') :
        code === 130 ? 'Выполнение прервано.' : 'Код завершения — ' + code + '.');
    });
    if (s.mode === 'debug') s.write('Enter — шаг    F7 — переменные    Ctrl+C — остановить\r\n');
  }

  function handleInput(s, data) {
    if (s !== current) return;
    s.flush();
    if (data === '\x03' || data === '\x1b[15;2~') return stop();
    if (s.finished) {
      if (/[\r\n]/.test(data)) stop();
      return;
    }
    if (data === '\x1b[18~') return variables();
    if (s.paused) {
      if (data === '\x1b[17~' || data === '\r' || data === '\n') next('step');
      else if (/^[cс]$/iu.test(data)) next('continue');
      return;
    }
    if (!s.child?.stdin.writable) return;
    if (data === '\x04') return s.child.stdin.end();
    if (data === '\x1b[A' || data === '\x1b[B') {
      if (!s.prompt) return;
      s.index = Math.min(s.history.length, Math.max(0, s.index + (data === '\x1b[A' ? -1 : 1)));
      s.buffer = s.history[s.index] || '';
      s.right = '';
      s.write('\r\x1b[2K' + s.prompt + s.buffer);
      return;
    }
    // Keep only the input either side of the cursor. The prompt belongs to
    // Python and may have no fixed length, e.g. when input() is running.
    const left = data === '\x1b[D' || data === '\x1b[H' || data === '\x1b[1~';
    const right = data === '\x1b[C' || data === '\x1b[F' || data === '\x1b[4~';
    if (left || right) {
      const source = left ? s.buffer : s.right;
      if (!source) return;
      const part = data === '\x1b[D' ? source.match(/.$/su)[0] :
        data === '\x1b[C' ? source.match(/^./su)[0] : source;
      s.buffer = left ? s.buffer.slice(0, -part.length) : s.buffer + part;
      s.right = left ? part + s.right : s.right.slice(part.length);
      s.write('\x1b[' + [...part].length + (left ? 'D' : 'C'));
      return;
    }
    if (data === '\x1b[3~') {
      if (s.right) {
        s.right = s.right.replace(/^./su, '');
        s.write('\x1b[P');
      }
      return;
    }
    data = data.replace(/\x1b\[(?:200|201)~/g, '').replace(/\r\n?/g, '\n');
    if (data.includes('\x1b')) return;
    let echo = '';
    for (const ch of data) {
      if (ch === '\n') {
        s.buffer += s.right;
        s.right = '';
        if (s.prompt && s.buffer.trim()) {
          s.history.push(s.buffer);
          if (s.history.length > 100) s.history.shift();
          s.index = s.history.length;
        }
        s.prompt = '';
        s.child.stdin.write(s.buffer + '\n');
        s.buffer = '';
        echo += '\r\n';
      } else if (ch === '\b' || ch === '\x7f') {
        if (s.buffer.length) {
          s.buffer = s.buffer.replace(/.$/su, '');
          echo += '\b\x1b[P';
        }
      } else if (ch >= ' ' || ch === '\t') {
        const input = ch === '\t' ? '    ' : ch;
        s.buffer += input;
        if (s.right) echo += '\x1b[' + (ch === '\t' ? 4 : 1) + '@';
        echo += input;
      }
    }
    s.write(echo);
  }

  function start(mode, uri) {
    if (!workspace.isTrusted) throw new Error('Запуск отключён в ограниченном режиме.');
    if (mode !== 'debug' && mode !== 'repl') throw new Error('Неизвестный режим Python.');
    const python = resolve(options.python) || (windows ?
      path.join(vscode.env.appRoot, 'school', 'python', 'python.exe') : '/usr/bin/python3');
    if (!path.isAbsolute(python) || !fs.existsSync(python)) throw new Error('Не найден Python.');
    if (mode === 'debug' && (!local(uri) || !/\.py$/i.test(uri.fsPath) ||
        !fs.statSync(uri.fsPath, { throwIfNoEntry: false })?.isFile())) {
      throw new Error('Для пошагового запуска сохраните файл Python.');
    }
    const folder = workspace.workspaceFolders?.[0]?.uri;
    const file = mode === 'debug' ? uri.fsPath : local(uri) ? path.dirname(uri.fsPath) :
      local(folder) ? folder.fsPath : os.homedir();
    const env = environment(options.env);
    stop();
    const emitter = new vscode.EventEmitter();
    const s = current = {
      mode, file, uri, env, python, resources: [emitter], paused: false, variables: false,
      buffer: '', right: '', history: [], index: 0, values: [], write: text => emitter.fire(text), flush() {},
    };
    try {
      if (mode === 'debug') {
        s.mark = window.createTextEditorDecorationType({
          isWholeLine: true, backgroundColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground'),
          borderColor: new vscode.ThemeColor('focusBorder'), borderStyle: 'solid', borderWidth: '0 0 0 3px',
        });
        s.resources.push(s.mark, window.onDidChangeVisibleTextEditors(() => paint(s)),
          workspace.onDidCloseTextDocument(doc => { if (doc.uri.fsPath === file && s === current) stop(); }),
          workspace.onDidChangeTextDocument(event => {
            if (event.document.uri.fsPath === file && event.contentChanges.length && s === current) stop();
          }));
      }
      const pty = {
        onDidWrite: emitter.event,
        open() {
          try { launch(s); }
          catch (err) { finish(s, 'Не удалось запустить Python. ' + err.message); }
        },
        close() { if (s === current) stop(false); },
        handleInput: data => handleInput(s, data),
      };
      s.terminal = window.createTerminal({
        name: mode === 'debug' ? 'По шагам · Python' : 'Консоль Python',
        iconPath: new vscode.ThemeIcon(mode === 'debug' ? 'debug-step-over' : 'terminal'),
        location: vscode.TerminalLocation.Panel, isTransient: true, pty,
      });
      context('pythonSession', mode);
      context('running', true);
      s.terminal.show(false);
      return true;
    } catch (error) {
      stop();
      throw error;
    }
  }

  return {
    start, step: () => next('step'), resume: () => next('continue'), variables,
    restart: () => current ? start(current.mode, current.uri) : false,
    stop: () => stop(), showOutput, dispose: () => stop(), get active() { return !!current; },
  };
}

module.exports = { createPythonSession };
