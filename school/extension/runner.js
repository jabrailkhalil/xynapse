'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { tools, packages, environment } = require('./runtime');

const languages = new Map([
  ['.kum', 'КуМир (учебный)'],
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

function showOutput() {
  current?.terminal.show(false);
}

function stop() {
  if (!current) return false;
  const { terminal, listener, vscode, build, actorJob } = current;
  current = undefined;
  listener.dispose();
  setRunning(vscode, false);
  terminal.dispose();
  actorJob?.dispose();
  removeBuild(build);
  return true;
}

function terminalEnvironment(file, compiler, build, context) {
  const env = environment();
  if (path.extname(file).toLowerCase() === '.py') Object.assign(env, packages(context));
  if (build) Object.assign(env, { XY_LIGHT_CPP: compiler, XY_LIGHT_BUILD: build });
  return { ...env, XY_LIGHT_SOURCE: file, XY_LIGHT_NODE: process.execPath };
}

async function runFile(vscode, uri, context, actorJob) {
  if (!vscode.workspace.isTrusted) {
    throw new Error('В ограниченном режиме запуск программ отключён. Открывайте только проверенные проекты.');
  }
  if (uri?.scheme !== 'file' || uri.authority || !path.isAbsolute(uri.fsPath)) {
    throw new Error('Сначала сохраните программу в файл на этом компьютере.');
  }

  const file = uri.fsPath;
  const language = actorJob?.native ? 'КуМир 2' : languages.get(path.extname(file).toLowerCase());
  if (!language) throw new Error('Выберите файл Python, JavaScript, TypeScript, C++, SQL, HTML или КуМир.');
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Не удалось найти программу. Сохраните файл и повторите запуск.');
  }
  const { python, compiler } = tools(vscode.env.appRoot);
  if (language === 'C++' && !fs.existsSync(compiler)) {
    if (process.platform === 'linux') throw Error('Установите компилятор g++.');
    throw new Error('Встроенный компилятор C++ отсутствует. Распакуйте Xynapse Light целиком.');
  }
  if (language !== 'HTML' && !fs.existsSync(python)) {
    if (process.platform === 'linux') throw Error('Установите Python 3.');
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
      env: { ...terminalEnvironment(file, compiler, build, context),
        ...(actorJob?.native ? { XY_LIGHT_KUMIR_KOD: actorJob.output } :
          actorJob ? { XY_LIGHT_KUMIR_DIR: actorJob.directory } : {}) },
      isTransient: true,
    });
  } catch (error) {
    removeBuild(build);
    throw error;
  }
  const listener = vscode.window.onDidCloseTerminal(closed => {
    if (closed === terminal) {
      listener.dispose();
      actorJob?.dispose();
      removeBuild(build);
      if (current?.terminal === terminal) {
        current = undefined;
        setRunning(vscode, false);
      }
    }
  });
  current = { terminal, listener, vscode, build, actorJob };
  setRunning(vscode, true);
  terminal.show(false);
  return true;
}

module.exports = { runFile, stop, showOutput };
