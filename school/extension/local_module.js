'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

function localFile(vscode, uri) {
  if (!vscode.workspace.isTrusted || vscode.env.remoteName) {
    throw Error('Подключать библиотеки можно только в доверенной локальной папке.');
  }
  if (uri?.scheme !== 'file' || uri.authority || typeof uri.fsPath !== 'string' || !path.isAbsolute(uri.fsPath)
    || /^[\\/]{2}/.test(uri.fsPath) || (process.platform === 'win32' && uri.fsPath.slice(2).includes(':'))) {
    throw Error('Выберите файл на этом компьютере.');
  }
  return uri.fsPath;
}

async function regular(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Выберите обычный файл без ссылки.');
  return stat;
}

// Decide which snippet fits the saved program without loading it or the library.
async function prefix(file) {
  const handle = await fs.open(file, 'r');
  try {
    const bytes = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(bytes);
    return bytes.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function isESModule(program, ext) {
  if (ext === 'mjs' || ext === 'cjs') return ext === 'mjs';
  for (let dir = path.dirname(program); path.basename(dir) !== 'node_modules'; dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    try {
      await regular(manifest);
      const { type } = JSON.parse(await prefix(manifest));
      if (type === 'module' || type === 'commonjs') return type === 'module';
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || dir === path.dirname(dir)) break;
    }
  }
  return /^\s*(?:import\s+[^.(]|export\s+)|\bimport\.meta\b/m.test(await prefix(program));
}

async function importModule(vscode, uri) {
  const { window, env } = vscode;
  const program = localFile(vscode, uri);
  const ext = path.extname(program).slice(1).toLowerCase();
  const cpp = ['cpp', 'cxx', 'cc'].includes(ext);
  if (!cpp && !['js', 'mjs', 'cjs', 'ts'].includes(ext)) {
    throw Error('Откройте программу на JavaScript, TypeScript или C++.');
  }
  await regular(program);
  const extensions = cpp ? ['h', 'hpp'] : ['js', 'cjs', 'mjs'];
  if (ext === 'ts') extensions.unshift('ts');
  const selected = await window.showOpenDialog({
    title: cpp ? 'Выберите заголовочный файл C++' : 'Выберите модуль',
    openLabel: 'Выбрать', canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
    filters: { [cpp ? 'Заголовочные файлы' : 'Модули']: extensions },
  });
  if (!selected?.length) return;
  const source = localFile(vscode, selected[0]);
  const name = path.basename(source);
  if (!extensions.includes(path.extname(name).slice(1)) || /\.d\.ts$/i.test(name)) {
    throw Error('Выберите библиотеку с расширением .' + extensions.join(', .') + '.');
  }
  // Keep both the include directive and Node URL literal unambiguous.
  if (!/^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_. -]*$/u.test(name)) {
    throw Error('В имени библиотеки можно использовать буквы, цифры, пробелы, точки, дефисы и подчёркивания.');
  }
  const original = await regular(source);
  const dir = await fs.realpath(path.dirname(program));
  const dest = path.join(dir, name);
  const confirm = 'Добавить';
  if (await window.showWarningMessage('Добавить «' + name + '» рядом с программой?', {
    modal: true,
    detail: source + '\n→ ' + dest + '\n\nДобавляйте файлы только из надёжных источников. Скопируется один файл без зависимостей. Код программы не изменится.',
  }, confirm) !== confirm) return;

  await regular(localFile(vscode, uri));
  const line = cpp ? '#include "' + name + '"' : await isESModule(program, ext)
    ? 'import * as lib from "./' + name + '";' : 'const lib = require("./' + name + '");';
  const current = await regular(localFile(vscode, selected[0]));
  if (original.dev !== current.dev || original.ino !== current.ino || original.size !== current.size
    || original.ctimeMs !== current.ctimeMs || dir !== await fs.realpath(path.dirname(program))) {
    throw Error('Файл или папка изменились. Выберите библиотеку ещё раз.');
  }
  try {
    await fs.copyFile(source, dest, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('Рядом с программой уже есть «' + name + '». Файл сохранён без изменений.');
    throw error;
  }
  const copy = 'Скопировать строку';
  // The caller serializes Run/Save until this command resolves. A notification
  // must not keep those controls disabled while waiting for a clipboard choice.
  void Promise.resolve(window.showInformationMessage('Файл добавлен. Вставьте в программу ' + line, copy))
    .then(choice => choice === copy && env.clipboard.writeText(line))
    .catch(() => window.showErrorMessage('Не удалось скопировать строку. Вставьте вручную ' + line));
}

module.exports = { importModule };
