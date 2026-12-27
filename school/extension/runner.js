'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const languages = new Map([
  ['.py', 'Python'], ['.js', 'JavaScript'], ['.mjs', 'JavaScript'], ['.cjs', 'JavaScript'],
  ['.cpp', 'C++'], ['.cc', 'C++'], ['.cxx', 'C++'],
  ['.ts', 'TypeScript'], ['.sql', 'SQL'], ['.html', 'HTML'], ['.htm', 'HTML']
]);

let current;

function setRunning(vscode, running) {
  void vscode.commands.executeCommand('setContext', 'xynapseLight.running', running);
}

function removeBuild(directory) {
  // A stopped process may briefly hold the executable open on Windows.
  if (!directory || path.dirname(directory) !== path.resolve(os.tmpdir()) ||
      !/^xynapse-light-[a-zA-Z0-9]{6}$/.test(path.basename(directory))) return;
  fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }, err => {
    if (err) console.warn('Не удалось удалить временный каталог C++.', err.message);
  });
}

function stop() {
  if (!current) return false;
  const { terminal, listener, vscode, build } = current;
  current = undefined;
  listener.dispose();
  setRunning(vscode, false);
  terminal.dispose();
  removeBuild(build);
  return true;
}

function terminalEnvironment(file, compiler, build) {
  // Avoid inheriting IDE credentials and hooks such as NODE_OPTIONS. strictEnv
  // also prevents VS Code from expanding variable syntax in a pupil's filename.
  const env = {};
  for (const [k, value] of Object.entries(process.env)) {
    if (/^(SystemRoot|SystemDrive|windir|Path|PATHEXT|ComSpec|TEMP|TMP|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH)$/i.test(k)) {
      env[k] = value;
    }
  }
  if (build) Object.assign(env, { XY_LIGHT_CPP: compiler, XY_LIGHT_BUILD: build });
  return { ...env, XY_LIGHT_SOURCE: file, XY_LIGHT_NODE: process.execPath };
}

async function runFile(vscode, uri, context) {
  if (!vscode.workspace.isTrusted) {
    throw new Error('В ограниченном режиме запуск программ отключён. Открывайте только проверенные проекты.');
  }
  if (uri?.scheme !== 'file' || uri.authority || !path.isAbsolute(uri.fsPath)) {
    throw new Error('Сначала сохраните программу в файл на этом компьютере.');
  }

  const file = uri.fsPath;
  const language = languages.get(path.extname(file).toLowerCase());
  if (!language) throw new Error('Выберите файл Python, JavaScript, TypeScript, C++, SQL или HTML.');
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Не удалось найти программу. Сохраните файл и повторите запуск.');
  }
  const python = path.join(vscode.env.appRoot, 'school', 'python', 'python.exe');
  const compiler = path.join(vscode.env.appRoot, 'school', 'cpp', 'bin', 'g++.exe');
  if (language === 'C++' && !fs.existsSync(compiler)) {
    throw new Error('Встроенный компилятор C++ отсутствует. Распакуйте Xynapse Light целиком.');
  }
  if (language !== 'HTML' && !fs.existsSync(python)) {
    throw new Error('Встроенный Python отсутствует. Распакуйте Xynapse Light целиком или переустановите редактор.');
  }

  stop();
  if (language === 'HTML') {
    if (!(await vscode.env.openExternal(uri))) {
      throw new Error('Система не открыла HTML-файл. Проверьте браузер по умолчанию.');
    }
    return true;
  }

  const build = language === 'C++' ? fs.mkdtempSync(path.join(os.tmpdir(), 'xynapse-light-')) : undefined;
  let terminal;
  try {
    // ConPTY needs a console application as its foreground process.
    // The launcher executes argument arrays directly, never via a shell.
    terminal = vscode.window.createTerminal({
      name: 'Запуск · ' + language,
      iconPath: new vscode.ThemeIcon('play'),
      location: vscode.TerminalLocation.Panel,
      shellPath: python,
      shellArgs: ['-I', '-B', '-X', 'utf8', '-u', path.join(__dirname, 'school_runner.py')],
      cwd: context.extensionPath,
      strictEnv: true,
      env: terminalEnvironment(file, compiler, build),
      isTransient: true,
    });
  } catch (error) {
    removeBuild(build);
    throw error;
  }
  const listener = vscode.window.onDidCloseTerminal(closed => {
    if (closed === terminal) {
      listener.dispose();
      removeBuild(build);
      if (current?.terminal === terminal) {
        current = undefined;
        setRunning(vscode, false);
      }
    }
  });
  current = { terminal, listener, vscode, build };
  setRunning(vscode, true);
  terminal.show(false);
  return true;
}

module.exports = { runFile, stop };
