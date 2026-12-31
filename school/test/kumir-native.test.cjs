'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { compatibleSource, fieldSnapshot } = require('../extension/kumir');
const { executable, compile, route, errors, encoding, canPreview, check } = require('../extension/kumir-native');
const app = process.env.XY_TEST_APP_ROOT;
const code = 'алг Таблица\nнач\nцелтаб а[1:2,1:2]\nа[2,1] := 42\nвывод а[2,1], нс\nкон\n';
const robot = 'использовать Робот\nалг\nнач\nвправо\nзакрасить\nкон\n';
const uri = file => ({ scheme: 'file', fsPath: file });
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xy-native-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Пример № 3 & 4.kum');
  return { dir, file };
}

test('route original courses, extra actors and ordinary programs separately', () => {
  assert.equal(route(code), 'console');
  assert.equal(route(robot), 'field');
  assert.equal(route('использовать Чертежник | Школа'), 'field');
  assert.equal(route('  использовать Черепаха'), 'field');
  assert.equal(route('использовать Водолей'), 'desktop');
  assert.equal(route(robot + '|@hidden\nалг @проверка\nнач\nкон'), 'desktop');
  assert.equal(route('использовать Робот\nиспользовать Черепаха'), 'desktop');
  assert.equal(route('использовать Файлы\n' + code), 'desktop');
  assert.equal(route('| использовать Робот\n' + code), 'console');
});

test('diagnostic locations accept Russian messages including a colon', () => {
  assert.deepEqual(errors('Ошибка: Класс 7 А.kum:4:3-7: Синтаксис: ошибка\r\n\r\n'), [
    { line: 4, start: 3, end: 7, message: 'Синтаксис: ошибка' }
  ]);
  assert.equal(errors('invalid').length, 0);
});

test('old and new Russian code encodings stay distinct', () => {
  assert.equal(encoding(Buffer.from(code, 'utf16le')), 'UTF-16LE');
  assert.equal(encoding(Buffer.from('\uFEFF' + code, 'utf16le').swap16()), 'UTF-16BE');
  assert.equal(encoding(Buffer.from(code)), undefined);
  assert.equal(encoding(Buffer.from('\uFEFF' + code)), 'UTF-8');
  assert.equal(encoding(Buffer.from('ab\u0000cde')), undefined);
});

test('older UTF-8 source can only become a separate compatible copy', async t => {
  const { dir, file } = await fixture(t);
  const target = path.join(dir, 'Копия.kum');
  await fs.writeFile(file, code);
  const vscode = { workspace: { isTrusted: true }, Uri: { file: uri }, window: { showSaveDialog: async () => undefined } };
  assert.equal(await compatibleSource(vscode, file), undefined);
  vscode.window.showSaveDialog = async () => uri(file);
  await assert.rejects(compatibleSource(vscode, file), /уже существует/);
  vscode.window.showSaveDialog = async () => uri(target);
  assert.equal(await compatibleSource(vscode, file), target);
  assert.equal(await fs.readFile(file, 'utf8'), code);
  assert.equal(await fs.readFile(target, 'utf8'), '\uFEFF' + code);
  assert.equal(await compatibleSource(vscode, target), target);
});

test('field handoff lifetime is independent of the original file', async () => {
  const snapshot = await fieldSnapshot('2 2\n0 0\n');
  assert.equal(await fs.readFile(snapshot.file, 'utf8'), '2 2\n0 0\n');
  await snapshot.dispose();
  await assert.rejects(fs.stat(snapshot.file), {code: 'ENOENT'});
});

test('never compile untrusted, unsaved or non-local documents', async () => {
  const doc = { uri: uri(path.resolve('ignored.kum')) };
  for (const [isTrusted, dirty, authority] of [[false,false,''], [true,true,''], [true,false,'remote']]) {
    doc.isDirty = dirty;
    doc.uri.authority = authority;
    await assert.rejects(check({ workspace: { isTrusted } }, doc), /доверенном/);
  }
});

test('packaged compiler and VM run a two-dimensional table across encodings', {skip: !app}, async t => {
  const { dir, file } = await fixture(t);
  const sentinel = file.replace(/\.kum$/, '.kod');
  await fs.writeFile(sentinel, 'Ученик');
  for (const buffer of [
    Buffer.from('\uFEFF' + code), Buffer.from(code), Buffer.from(code, 'utf16le'),
    Buffer.from('\uFEFF' + code, 'utf16le'), Buffer.from('\uFEFF' + code, 'utf16le').swap16()
  ]) {
    await fs.writeFile(file, buffer);
    const job = await compile(app, file);
    try {
      assert.deepEqual(job.issues, []);
      const output = execFileSync(executable(app, 'run'), ['-p', job.output],
        { cwd: dir, timeout: 8000, windowsHide: true });
      assert.equal(output.toString().trim(), '42');
    } finally { await job.dispose?.(); }
    await assert.rejects(fs.stat(job.output), { code: 'ENOENT' });
    assert.deepEqual(await fs.readFile(file), buffer);
    assert.equal(await fs.readFile(sentinel, 'utf8'), 'Ученик');
  }
});

test('native console preserves all lines after a count when the program reads the line ending', {skip: !app}, async t => {
  const { dir, file } = await fixture(t);
  const lines = ['алг', 'нач', 'цел n, i', 'лит остаток, строка', 'ввод n', 'ввод остаток',
    'нц для i от 1 до n', 'ввод строка', 'вывод строка, нс', 'кц', 'кон', ''];
  await fs.writeFile(file, '\uFEFF' + lines.join('\n'));
  const job = await compile(app, file);
  try {
    assert.deepEqual(job.issues, []);
    for (const ending of ['\n', '\r\n']) {
      const input = '3' + ending + 'pear\napple\nplum\n';
      const result = execFileSync(executable(app, 'run'), ['-p', job.output],
        { cwd: dir, input, timeout: 8000, windowsHide: true });
      assert.equal(result.toString().replaceAll('\r\n', '\n'), 'pear\napple\nplum\n');
    }
  } finally { await job.dispose?.(); }
});

test('official compiler failure never exposes an executable to the terminal', {skip: !app}, async t => {
  const { file } = await fixture(t);
  await fs.writeFile(file, '\uFEFFалг\nнач\nцел число\nчисло = 2\nкон\n');
  const result = await compile(app, file);
  assert.equal(result.issues[0].line, 4);
  assert.match(result.issues[0].message, /[а-я]/i);
  assert.equal(result.output, undefined);
  assert.equal(result.native, undefined);
});

test('only supported programs are eligible for the side panel', {skip: !app}, async () => {
  assert.equal(await canPreview(app, robot), true);
  assert.equal(await canPreview(app, 'использовать Робот\n' + code), false);
  assert.equal(await canPreview(app, ' '.repeat(524289)), false);
});
