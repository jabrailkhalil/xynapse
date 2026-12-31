'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tools, packages, environment } = require('./runtime');

const requirement = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?(?:==[a-z0-9][a-z0-9._+!-]*)?$/i;
function validName(value) {
  return typeof value === 'string' && value.length <= 160 && requirement.test(value);
}

// --no-index still lets pip follow a direct URL in a wheel's Requires-Dist.
// Apply the offline policy to pip itself, including transitive dependencies.
const offlinePip = [
  'import runpy, sys',
  'def offline(event, args):',
  '    if event in ("socket.getaddrinfo", "socket.gethostbyname", "socket.connect", "socket.sendto"):',
  '        raise OSError("XY_LIGHT_OFFLINE_URL")',
  'sys.addaudithook(offline)',
  'runpy.run_module("pip", run_name="__main__", alter_sys=True)',
].join('\n');

function argumentsFor(source, target, local) {
  if (!path.isAbsolute(target)) throw Error('Недоступна папка библиотек.');
  if (local ? !path.isAbsolute(source) || !/\.whl$/i.test(source) : !validName(source)) {
    throw Error('Укажите название библиотеки или выберите файл .whl.');
  }
  return ['-I', '-B', '-X', 'utf8', ...(local ? ['-c', offlinePip] : ['-m', 'pip']),
    '--isolated', '--disable-pip-version-check',
    '--no-cache-dir', '--no-input', '--retries', local ? '0' : '1', '--timeout', '20', 'install',
    '--only-binary=:all:', '--no-compile', '--no-warn-script-location', '--upgrade', '--target', target,
    ...(local ? ['--no-index', '--find-links', path.dirname(source)] : ['--index-url', 'https://pypi.org/simple']),
    '--', source];
}

function runPython(binary, args, cwd, local, cancellation) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd, windowsHide: true, shell: false,
      env: { ...environment(), PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : '/dev/null' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', data => { log = (log + data).slice(-4096); });
    }
    const listener = cancellation?.onCancellationRequested(() => child.kill());
    child.once('error', () => reject(Error('Не удалось запустить Python. Проверьте установку редактора.')));
    child.once('close', code => {
      listener?.dispose();
      if (cancellation?.isCancellationRequested) return resolve(false);
      if (code === 0) return resolve(true);
      if (/no space left|not enough space|WinError 112/i.test(log)) {
        return reject(Error('На диске не хватает места для установки библиотеки.'));
      }
      if (/no module named pip/i.test(log)) return reject(Error('Для установки библиотек нужен пакет python3-pip.'));
      if (/Package path conflict/.test(log)) {
        return reject(Error('Новая библиотека заменяет файл другой библиотеки. Установка отменена, прежние файлы сохранены.'));
      }
      if (local && /XY_LIGHT_OFFLINE_URL|connection|network|timed out|proxyerror/i.test(log)) {
        return reject(Error('Зависимость требует доступа к сети. Выберите комплект библиотек для установки без интернета.'));
      }
      if (/permission denied|access is denied|WinError 5|WinError 32/i.test(log)) {
        return reject(Error('Закройте запущенные программы Python и проверьте доступ к папке профиля.'));
      }
      if (/connection|network|timed out|certificate|proxyerror/i.test(log)) {
        return reject(Error('Не удалось подключиться к PyPI. Проверьте сеть или выберите файл .whl.'));
      }
      if (!cancellation) return reject(Error('Не удалось обновить папку библиотек. Закройте другие окна редактора и повторите установку.'));
      reject(Error(local ? 'Проверьте совместимость файла .whl и наличие зависимостей рядом с ним.' :
        'Проверьте имя и версию библиотеки. Для этой системы нужен готовый пакет .whl.'));
    });
  });
}

async function install(binary, source, target, local, cancellation) {
  const args = argumentsFor(source, target, local);
  if (cancellation.isCancellationRequested) return false;
  const parent = path.dirname(target);
  let staging;
  try {
    await fs.mkdir(parent, { recursive: true });
    staging = await fs.mkdtemp(path.join(parent, '.wheel-'));
  } catch {
    throw Error('Не удалось создать временную папку. Проверьте свободное место и доступ к папке профиля.');
  }
  try {
    if (cancellation.isCancellationRequested) return false;
    args[args.indexOf('--target') + 1] = staging;
    const ready = await runPython(binary, args, parent, local, cancellation);
    if (!ready || cancellation.isCancellationRequested) return false;
    // pip --target --upgrade replaces whole top-level folders. Merge shared
    // namespaces first. Never interrupt the final switch between directories.
    return await runPython(binary, ['-I', '-B', '-X', 'utf8',
      path.join(__dirname, 'publish_packages.py'), staging, target], parent, local);
  } finally {
    await fs.rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() =>
      console.warn('Не удалось удалить временную папку установки библиотеки.'));
  }
}

function createInstaller(vscode, context) {
  const { window, workspace } = vscode;
  let busy = false;
  return async function chooseLibrary() {
    if (busy) return;
    if (!workspace.isTrusted || vscode.env.remoteName) throw Error('Установка доступна в доверенном локальном окне.');
    const target = packages(context).XY_LIGHT_PACKAGES;
    if (!target) throw Error('Недоступна папка библиотек.');
    busy = true;
    try {
      const choice = await window.showQuickPick([
        { label: 'Из PyPI', description: 'По названию' },
        { label: 'Из файла .whl', description: 'Без интернета', local: true }
      ], { placeHolder: 'Установить библиотеку Python' });
      if (!choice) return;
      const local = !!choice.local;
      let source;
      if (local) {
        const picked = await window.showOpenDialog({ canSelectMany: false, canSelectFiles: true,
          canSelectFolders: false, filters: { 'Библиотека Python': ['whl'] }, openLabel: 'Установить' });
        if (!picked?.length) return;
        if (picked[0].scheme !== 'file' || picked[0].authority) throw Error('Выберите локальный файл .whl.');
        source = picked[0].fsPath;
      } else {
        source = (await window.showInputBox({
          title: 'Установить из PyPI', placeHolder: 'Название библиотеки, например requests',
          prompt: 'Устанавливайте библиотеки только из проверенных источников.',
          validateInput: value => validName(value.trim()) ? null : 'Введите имя или имя с версией, например requests==2.32.5.'
        }))?.trim();
      }
      if (!source || !workspace.isTrusted || vscode.env.remoteName) return;
      const label = local ? path.basename(source) : source;
      const ok = await window.withProgress({
        location: vscode.ProgressLocation.Notification, title: 'Установка ' + label, cancellable: true
      }, (_, token) => install(tools(vscode.env.appRoot).python, source, target, local, token));
      if (ok) void window.showInformationMessage('Установлено ' + label + '. Библиотека доступна при следующем запуске Python.');
    } finally { busy = false; }
  };
}
module.exports = { createInstaller, validName, install, argumentsFor };
