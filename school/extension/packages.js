'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tools, packages, environment } = require('./runtime');

const requirement = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?(?:==[a-z0-9][a-z0-9._+!-]*)?$/i;
function validName(value) {
  return typeof value === 'string' && value.length <= 160 && requirement.test(value);
}

// This module is loaded on demand. The catalogue is local and never queries PyPI
// to populate the picker, even when an Internet connection is available.
const suggestions = [
  ['Pillow', 'Работа с изображениями', 'from PIL import Image'],
  ['pygame-ce', 'Игры и анимация', 'import pygame'],
  ['matplotlib', 'Построение графиков', 'import matplotlib.pyplot as plt'],
  ['numpy', 'Массивы и вычисления', 'import numpy as np'],
  ['sympy', 'Уравнения и формулы', 'import sympy'],
  ['openpyxl', 'Таблицы Excel', 'import openpyxl'],
  ['requests', 'Запросы к сайтам', 'import requests'],
];

// Only show the packages in this Light profile. Do not run Python, import a
// package or execute a .pth file to discover its version.
const packageFolder = /^([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)-([a-z0-9][a-z0-9._+!]*)\.dist-info$/i;
const canonical = name => name.replace(/[-_.]+/g, '-').toLowerCase();
async function installed(target) {
  try {
    const stat = await fs.lstat(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error();
    const entries = await fs.readdir(target, { withFileTypes: true });
    return entries.flatMap(entry => {
      const parts = entry.isDirectory() && packageFolder.exec(entry.name);
      if (!parts) return [];
      const name = canonical(parts[1]);
      return [{ label: name, description: parts[2], folder: entry.name }];
    }).sort((a, b) => a.label.localeCompare(b.label));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw Error('Не удалось открыть папку библиотек этого профиля.');
  }
}

// --no-index still lets pip follow a direct URL in a wheel's Requires-Dist.
// Apply the offline policy to pip itself, including transitive dependencies.
// A wheel install needs no build tools or external VCS clients.
const offlinePip = [
  'import runpy, sys',
  'def offline(event, args):',
  '    if event in ("socket.getaddrinfo", "socket.gethostbyname", "socket.connect", "socket.sendto"):',
  '        raise OSError("XY_LIGHT_OFFLINE_URL")',
  '    if event in ("subprocess.Popen", "os.system", "os.exec", "os.spawn", "os.posix_spawn"):',
  '        raise OSError("XY_LIGHT_OFFLINE_PROCESS")',
  'sys.addaudithook(offline)',
  'runpy.run_module("pip", run_name="__main__", alter_sys=True)',
].join('\n');

function argumentsFor(source, target, local) {
  if (!path.isAbsolute(target)) throw Error('Недоступна папка библиотек.');
  if (local ? !path.isAbsolute(source) || /^[\\/]{2}/.test(source) || !/\.whl$/i.test(source) : !validName(source)) {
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
      const blocked = /XY_LIGHT_REQUIRED_BY:([a-z0-9._-]+)/i.exec(log);
      if (blocked) return reject(Error('Библиотека ' + blocked[1] + ' зависит от этой версии. Изменения отменены.'));
      if (/XY_LIGHT_CHANGED/.test(log)) return reject(Error('Список библиотек изменился. Откройте его заново.'));
      if (/XY_LIGHT_INCOMPLETE|Unexpected link/.test(log)) {
        return reject(Error('Файлы библиотеки изменены или повреждены. Папка профиля оставлена без изменений.'));
      }
      if (/no space left|not enough space|WinError 112/i.test(log)) {
        return reject(Error('На диске не хватает места для изменения библиотек.'));
      }
      if (/no module named pip/i.test(log)) return reject(Error('Для установки библиотек нужен пакет python3-pip.'));
      if (/Package path conflict/.test(log)) {
        return reject(Error('Новая библиотека заменяет файл другой библиотеки. Установка отменена, прежние файлы сохранены.'));
      }
      if (local && /XY_LIGHT_OFFLINE_PROCESS/.test(log)) {
        return reject(Error('Зависимость требует внешней программы. Выберите готовые файлы .whl для всех зависимостей.'));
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

async function stageChange(target, prepare) {
  if (!path.isAbsolute(target)) throw Error('Недоступна папка библиотек.');
  const parent = path.dirname(target);
  let staging;
  try {
    await fs.mkdir(parent, { recursive: true });
    staging = await fs.mkdtemp(path.join(parent, '.wheel-'));
  } catch {
    throw Error('Не удалось создать временную папку. Проверьте свободное место и доступ к папке профиля.');
  }
  try {
    return await prepare(staging, parent);
  } finally {
    await fs.rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() =>
      console.warn('Не удалось удалить временную папку установки библиотеки.'));
  }
}

function publish(binary, staging, target, ...opts) {
  // Never interrupt the final switch between directories.
  return runPython(binary, ['-I', '-B', '-X', 'utf8',
    path.join(__dirname, 'publish_packages.py'), staging, target, ...opts], path.dirname(target), false);
}

async function install(binary, source, target, local, cancellation) {
  const args = argumentsFor(source, target, local);
  if (cancellation.isCancellationRequested) return false;
  return stageChange(target, async (staging, parent) => {
    if (cancellation.isCancellationRequested) return false;
    args[args.indexOf('--target') + 1] = staging;
    const ready = await runPython(binary, args, parent, local, cancellation);
    if (!ready || cancellation.isCancellationRequested) return false;
    // pip --target --upgrade replaces whole top-level folders. Merge shared
    // namespaces first.
    return publish(binary, staging, target);
  });
}

async function remove(binary, target, folder) {
  if (!packageFolder.test(folder)) throw Error('Выберите библиотеку из списка.');
  return stageChange(target, staging => publish(binary, staging, target, '--remove', folder));
}

function createInstaller(vscode, context) {
  const { window, workspace } = vscode;
  const localWindow = () => workspace.isTrusted && !vscode.env.remoteName;
  const online = () => workspace.getConfiguration('xynapseLight.python').get('allowOnlinePackages', true);
  const python = () => tools(vscode.env.appRoot).python;
  const offline = { label: 'Из файла .whl', description: 'Без интернета', local: true };
  let busy = false;

  async function manage(target, choice) {
    const name = choice.label;
    const action = await window.showQuickPick([
      ...(online() ? [{ label: 'Установить другую версию…', description: 'Из PyPI', source: name }] : []),
      offline,
      { label: 'Удалить из профиля…', remove: true }
    ], { title: name + ' ' + choice.description, placeHolder: 'Действие с библиотекой' });
    if (!action?.remove) return action;
    const confirm = 'Удалить';
    const answer = await window.showWarningMessage(
      'Удалить ' + name + ' ' + choice.description + ' из этого профиля?',
      { modal: true, detail: 'Программы, которые используют эту библиотеку, перестанут запускаться без неё.' }, confirm);
    if (answer !== confirm || !localWindow()) return;
    await window.withProgress({
      location: vscode.ProgressLocation.Notification, title: 'Удаление ' + name, cancellable: false
    }, () => remove(python(), target, choice.folder));
    void window.showInformationMessage('Библиотека ' + name + ' удалена из профиля. Изменения вступят в силу при следующем запуске Python.');
  }

  async function chooseSource(target) {
    const libraries = await installed(target);
    const connected = online();
    const choices = [
      ...(connected ? [{ label: 'Из PyPI', description: 'Название или точная версия' }] : []),
      offline,
      ...(connected ? [{ label: 'Учебные библиотеки', description: 'Выбрать из списка PyPI', catalogue: true }] : []),
    ];
    if (libraries.length) choices.push({
      kind: vscode.QuickPickItemKind.Separator, label: 'Установлены в этом профиле'
    }, ...libraries);
    const choice = await window.showQuickPick(choices, {
      title: 'Библиотеки Python',
      placeHolder: libraries.length ? 'Установить или изменить библиотеку' : 'Установить библиотеку Python',
      matchOnDescription: true
    });
    if (choice?.folder) return manage(target, choice);
    if (!choice?.catalogue) return choice;
    return window.showQuickPick(suggestions.map(([label, description, detail]) => {
      const found = libraries.find(lib => lib.label === canonical(label));
      return { label, source: label, description, detail: found ? detail + '   ·   Установлена версия ' + found.description : detail };
    }), { title: 'Учебные библиотеки', placeHolder: 'Выберите библиотеку для установки из PyPI', matchOnDescription: true });
  }

  return async function chooseLibrary() {
    if (busy) return;
    if (!localWindow()) throw Error('Управление библиотеками доступно в доверенном локальном окне.');
    const target = packages(context).XY_LIGHT_PACKAGES;
    if (!target) throw Error('Недоступна папка библиотек.');
    busy = true;
    try {
      const choice = await chooseSource(target);
      if (!choice || !localWindow()) return;
      const local = !!choice.local;
      let source;
      if (local) {
        const picked = await window.showOpenDialog({ canSelectMany: false, canSelectFiles: true,
          canSelectFolders: false, filters: { 'Библиотека Python': ['whl'] }, openLabel: 'Установить' });
        if (!picked?.length) return;
        if (picked[0].scheme !== 'file' || picked[0].authority) throw Error('Выберите локальный файл .whl.');
        source = picked[0].fsPath;
      } else {
        if (!online()) return;
        source = (await window.showInputBox({
          title: 'Установить из PyPI', value: choice.source || '',
          placeHolder: 'Название, например requests или requests==2.32.5',
          prompt: 'Нажмите Enter для установки. Выбирайте библиотеки только из проверенных источников.',
          validateInput: value => validName(value.trim()) ? null : 'Введите имя или имя с версией, например requests==2.32.5.'
        }))?.trim();
      }
      if (!source || !localWindow() || (!local && !online())) return;
      const label = local ? path.basename(source) : source;
      const ok = await window.withProgress({
        location: vscode.ProgressLocation.Notification, title: 'Установка ' + label, cancellable: true
      }, (_, token) => install(python(), source, target, local, token));
      if (ok) void window.showInformationMessage('Установлено ' + label + '. Библиотека доступна при следующем запуске Python.');
    } finally { busy = false; }
  };
}
module.exports = { createInstaller, validName, install, argumentsFor, installed, remove };
