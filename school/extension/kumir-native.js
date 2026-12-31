'use strict';

// Only the compiler and VM shipped with this installation may run inside
// Light. A workspace, source file or local .kod never selects a toolchain.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { environment } = require('./runtime');
const win = process.platform === 'win32';

function executable(app, name) {
  return path.join(app, 'school', 'kumir2', 'bin', 'kumir2-' + name + (win ? '.exe' : ''));
}

function route(text) {
  // Teacher metadata, external actors and mixed actors require the original GUI.
  if (/^\s*(?:исп\s|алг[ \t]+[^|\n]*@|\|#%%)|\|@(?:hidden|protected)/imu.test(text)) return 'desktop';
  const modules = Array.from(text.matchAll(/^\s*использовать[ \t]+([^|#\r\n]+)/gim),
    match => match[1].trim().toLowerCase().replaceAll('ё', 'е'));
  if (!modules.length) return 'console';
  if (modules.length === 1 && ['робот', 'черепаха', 'чертежник'].includes(modules[0])) return 'field';
  return 'desktop';
}

function errors(stderr) {
  const messages = [];
  for (const line of stderr.split(/\r?\n/)) {
    const found = /:(\d+):(\d+)-(\d+):\s*(.+)/.exec(line);
    if (found && messages.length < 100) {
      messages.push({ line: Number(found[1]), start: Number(found[2]), end: Number(found[3]), message: found[4].trim() });
    }
  }
  return messages;
}

// Old Russian .kum files without a BOM are normally UTF-16LE. The high
// byte of Cyrillic is 04 and the high byte of ASCII is 00. Check the lane
// rather than treating a single NUL as evidence of a text encoding.
function legacyEncoding(data) {
  if (data.length < 6 || data.length % 2) return;
  const count = Math.min(data.length / 2, 2048);
  let high = 0;
  for (let i = 1; i < 2 * count; i += 2) {
    if (data[i] === 0 || data[i] === 4) high++;
  }
  if (high >= count * 0.8) return 'utf16le';
}

function encoding(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return 'UTF-16LE';
  if (data[0] === 0xfe && data[1] === 0xff) return 'UTF-16BE';
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return 'UTF-8';
  if (legacyEncoding(data)) return 'UTF-16LE';
}

async function compile(app, source) {
  if (!path.isAbsolute(source) || /^[\\/]{2}/.test(source) || !/\.kum$/i.test(source)) {
    throw Error('Сохраните файл .kum на этом компьютере.');
  }
  const info = await fs.stat(source);
  if (!info.isFile() || info.size > 4 * 1024 * 1024) throw Error('Откройте эту программу в полном КуМир 2.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xy-kumir2-'));
  let released = false;
  const dispose = async () => {
    if (released) return;
    released = true;
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
      .catch(() => console.warn('Не удалось удалить временный файл компилятора КуМир 2.'));
  };
  try {
    const binary = executable(app, 'bc');
    const output = path.join(dir, 'program.kod');
    const data = await fs.readFile(source);
    const codec = encoding(data);
    let input = source;
    // The rc11 CLI only accepts a lowercase suffix.
    if (!source.endsWith('.kum')) {
      input = path.join(dir, 'program.kum');
      await fs.writeFile(input, data, { flag: 'wx' });
    }
    const args = [...(win ? [] : ['--pipe']), ...(codec ? [] : ['-e=UTF-8']), '-o=' + output, input];
    const result = await new Promise(resolve => {
      const child = execFile(binary, args, {
        cwd: dir, shell: false, windowsHide: true, encoding: 'buffer',
        env: environment(), timeout: 20000, maxBuffer: 1024 * 1024
      }, (error, stdout, stderr) => resolve({ error, stderr }));
      child.stdin?.end();
    });
    const message = new TextDecoder(win ? 'ibm866' : 'utf-8').decode(result.stderr || new Uint8Array());
    const issues = errors(message);
    // The upstream compiler can create bytecode for invalid programs, and a
    // failed file write can return zero. Both conditions must be checked.
    if (result.error || issues.length) {
      if (issues.length) {
        await dispose();
        return { issues };
      }
      if (result.error?.killed) throw Error('КуМир 2 не завершил проверку за 20 секунд.');
      throw Error('Не удалось проверить программу в КуМир 2. ' +
        (message.trim().slice(0, 300) || 'Проверьте установку редактора.'));
    }
    const stat = await fs.lstat(output).catch(() => null);
    if (!stat?.isFile() || !stat.size) throw Error('Компилятор КуМир 2 не создал исполняемый файл.');
    return { issues, native: true, directory: dir, output, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

// Run the parser only. A program accepted by the original compiler but
// outside the replay subset must go to the full IDE before any side effect.
function canPreview(app, source) {
  if (Buffer.byteLength(source) > 512 * 1024) return Promise.resolve(false);
  return new Promise(resolve => {
    const { python } = require('./runtime').tools(app);
    const child = execFile(python, ['-I', '-B', '-X', 'utf8', path.join(__dirname, 'kumir_runner.py'), '--can-preview'],
      { cwd: __dirname, env: environment(), timeout: 6000, windowsHide: true },
      error => resolve(!error));
    child.stdin?.on('error', () => {});
    child.stdin?.end(source, 'utf8');
  });
}

async function check(vscode, doc, report, keep = false, current = () => vscode.window.activeTextEditor?.document === doc) {
  if (!doc || doc.isDirty || doc.isClosed || doc.uri.scheme !== 'file' ||
      doc.uri.authority || !vscode.workspace.isTrusted || vscode.env.remoteName) {
    throw Error('Сохраните программу в доверенном локальном окне.');
  }
  const version = doc.version;
  const job = await compile(vscode.env.appRoot, doc.uri.fsPath);
  try {
    if (doc.isClosed || doc.isDirty || version !== doc.version ||
        !current() || !vscode.workspace.isTrusted) {
      throw Error('Программа изменилась. Повторите проверку.');
    }
    for (const issue of job.issues) {
      if (issue.line >= 1 && issue.line <= doc.lineCount &&
          /^\s*использовать\s+Чертёжник\s*(?:[|#]|$)/i.test(doc.lineAt(issue.line - 1).text)) {
        issue.message = 'В строке «использовать Чертежник» КуМир 2 ожидает букву «е».';
      }
    }
    report(doc, job.issues);
    if (job.issues.length) {
      const first = job.issues[0];
      const row = doc.lineAt(Math.min(doc.lineCount - 1, Math.max(0, first.line - 1)));
      const editor = vscode.window.visibleTextEditors.find(item => item.document === doc);
      editor?.revealRange(row.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      vscode.window.setStatusBarMessage('КуМир 2 · Строка ' + first.line + ' · ' + first.message, 8000);
    } else if (keep) {
      return job;
    } else {
      void vscode.window.showInformationMessage('КуМир 2 · Программа компилируется без ошибок.');
    }
  } catch (error) {
    await job.dispose?.();
    throw error;
  }
  await job.dispose?.();
}

module.exports = { executable, encoding, legacyEncoding, route, errors, compile, check, canPreview };
