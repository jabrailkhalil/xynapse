'use strict';

// Open the actual KuMir GUI. A teacher may select the school's own edition.
// Neither a .kum file nor its workspace may choose the application to launch.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const os = require('node:os');
const { executable, encoding } = require('./kumir-native');

const windows = process.platform === 'win32';
const viewers = ['open', 'classic', 'ide', 'teacher', 'highgrade']
  .map(name => 'kumir2-' + name + (windows ? '.exe' : ''));

function local(filename) {
  return typeof filename === 'string' && path.isAbsolute(filename) &&
    !/^[\\/]{2}/.test(filename) && (!windows || /^[A-Za-z]:[\\/]/.test(filename));
}

async function usable(binary) {
  if (!local(binary) || !viewers.includes(path.basename(binary).toLowerCase())) return false;
  try {
    if (!(await fs.stat(binary)).isFile()) return false;
    await fs.access(binary, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function discover() {
  const dirs = windows ? [] : ['/usr/bin', '/usr/local/bin'];
  const roots = windows ?
    [...new Set([process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(local))] : ['/opt'];
  for (const root of roots) {
    const names = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    const versions = names.filter(d => d.isDirectory() && /^kumir[-_ ]?2/i.test(d.name));
    versions.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
    for (const d of versions) dirs.push(path.join(root, d.name, 'bin'));
  }
  // Never search the working directory, PATH or a shell file association.
  for (const dir of dirs) {
    for (const exe of viewers) {
      const binary = path.join(dir, exe);
      if (await usable(binary)) return binary;
    }
  }
}

async function choose(vscode, invalid) {
  const exe = viewers[0];
  const message = invalid ?
    'Не найдено приложение КуМир 2 по указанному пути.' :
    'Для дополнительных исполнителей и учительских проверок выберите установленный КуМир 2. Робот, Черепаха и Чертёжник уже доступны в Light.';
  const action = 'Выбрать программу…';
  if (await vscode.window.showInformationMessage(message, action) !== action) return;
  const [uri] = await vscode.window.showOpenDialog({
    title: 'Выберите ' + exe + ' в папке bin КуМир 2. Light запомнит путь.',
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    ...(windows ? { filters: { 'КуМир 2': ['exe'] } } : {}),
    openLabel: 'Открыть в КуМир 2',
  }) || [];
  if (!uri) return;
  if (uri.scheme !== 'file' || uri.authority || !await usable(uri.fsPath)) {
    throw Error('Выберите ' + exe + ' или приложение kumir2-classic, kumir2-ide, kumir2-teacher, kumir2-highgrade.');
  }
  return uri.fsPath;
}

async function compatibleSource(vscode, file) {
  // Older official releases interpret a file without a marker as UTF-16.
  // Offer an explicit copy instead of converting a student's file in place.
  const data = await fs.readFile(file);
  if (encoding(data)) return file;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch { throw Error('Откройте файл в исходной кодировке и сохраните копию в UTF-8 с BOM.'); }
  const next = await vscode.window.showSaveDialog({
    title: 'Для КуМир 2 нужна метка кодировки. Сохраните отдельную копию.',
    saveLabel: 'Сохранить копию и открыть',
    defaultUri: vscode.Uri.file(file.replace(/\.kum$/i, ' — КуМир 2.kum')),
    filters: { 'Программа КуМир': ['kum'] }
  });
  if (!next) return;
  if (!vscode.workspace.isTrusted || next.scheme !== 'file' || next.authority ||
      !local(next.fsPath) || !/\.kum$/i.test(next.fsPath)) throw Error('Выберите локальный файл .kum.');
  try {
    await fs.writeFile(next.fsPath, '\uFEFF' + text, { flag: 'wx', encoding: 'utf8' });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('Файл уже существует. Выберите новое имя для копии.');
    throw error;
  }
  return next.fsPath;
}

async function fieldSnapshot(contents) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xy-field-'));
  const file = path.join(dir, 'robot.fil');
  async function dispose() {
    // Do not remove a file the student changed in the other application.
    if (await fs.readFile(file, 'utf8').catch(() => null) === contents) {
      await fs.unlink(file).catch(() => {});
    }
    await fs.rmdir(dir).catch(() => {});
  }
  try { await fs.writeFile(file, contents, { flag: 'wx', encoding: 'utf8' }); }
  catch (error) { await dispose(); throw error; }
  return { file, dispose };
}

async function openExternal(vscode, uri, options = {}) {
  const canOpen = () => vscode.workspace.isTrusted && !vscode.env?.remoteName && uri?.scheme === 'file' && !uri.authority &&
    local(uri.fsPath) && path.extname(uri.fsPath).toLowerCase() === '.kum';
  if (!canOpen()) throw Error('Сохраните файл .kum в доверенном локальном окне.');
  const settings = vscode.workspace.getConfiguration('xynapseLight.kumir');
  const configured = settings.inspect('executable')?.globalValue;
  const bundled = vscode.env?.appRoot && executable(vscode.env.appRoot, options.teacher ? 'teacher' : 'classic');
  const available = await usable(bundled);
  if (options.teacher && !available) throw Error('Модуль КуМир 2 для учителя не найден. Проверьте установку Light.');
  let binary = options.teacher ? bundled : configured || (available ? bundled : await discover());
  let remember = false;
  if (!await usable(binary)) {
    binary = await choose(vscode, !!configured);
    if (!binary) return false;
    remember = true;
  }
  const stat = await fs.stat(uri.fsPath).catch(() => undefined);
  if (!canOpen() || !stat?.isFile()) throw Error('Проверьте путь к программе .kum и доступ к файлу.');
  const source = vscode.env?.appRoot ? await compatibleSource(vscode, uri.fsPath) : uri.fsPath;
  if (!source || !canOpen()) return false;
  const snapshot = options.field && !/^kumir2-open/i.test(path.basename(binary)) ?
    await fieldSnapshot(options.field) : undefined;
  const args = snapshot ? ['--field=' + snapshot.file, source] : [source];
  await new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      shell: false, detached: true, stdio: 'ignore', cwd: path.dirname(binary)
    });
    if (snapshot) child.once('close', snapshot.dispose);
    child.once('error', () => reject(Error('Не удалось открыть КуМир 2. Проверьте путь к приложению в настройках.')));
    child.once('spawn', () => { child.unref(); resolve(); });
  }).catch(async error => { await snapshot?.dispose(); throw error; });
  if (remember) {
    try {
      await settings.update('executable', binary, vscode.ConfigurationTarget.Global);
    } catch {
      void vscode.window.showWarningMessage('КуМир 2 открыт, но путь к нему не удалось сохранить в настройках.');
    }
  }
  return true;
}

module.exports = { openExternal, compatibleSource, fieldSnapshot };
