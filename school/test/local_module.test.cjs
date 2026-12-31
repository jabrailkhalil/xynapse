'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { importModule } = require('../extension/local_module');
const { environment } = require('../extension/runtime');

function fixture(t, program = 'main.js', library = 'числа.js', code = 'module.exports = { value: 42 };', initial = '') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-модуль '));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('xy-модуль '));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const app = path.join(root, 'проект ученика');
  fs.mkdirSync(app);
  const main = { scheme: 'file', fsPath: path.join(app, program) };
  const source = { scheme: 'file', fsPath: path.join(root, library) };
  const dest = path.join(app, library);
  fs.writeFileSync(main.fsPath, initial);
  fs.writeFileSync(source.fsPath, code);
  const clipboard = [];
  const vscode = {
    workspace: { isTrusted: true }, env: { clipboard: { writeText(line) { clipboard.push(line); } } },
    window: {
      async showOpenDialog(options) {
        assert.equal(options.canSelectMany, false);
        assert.equal(options.canSelectFolders, false);
        return [source];
      },
      async showWarningMessage(_, options, confirm) {
        assert.equal(options.modal, true);
        assert.ok(options.detail.includes(source.fsPath));
        assert.ok(options.detail.includes(dest));
        return confirm;
      },
      async showInformationMessage(_, copy) { return copy; },
    },
  };
  return { root, main, source, dest, clipboard, vscode, add: () => importModule(vscode, main) };
}

test('import only copies the chosen file, never runs it or changes the program', async t => {
  const f = fixture(t, 'main.ts', 'Учебный модуль.ts', 'throw Error("not for execution");', 'const x: number = 1;');
  await f.add();
  assert.deepEqual(fs.readFileSync(f.dest), fs.readFileSync(f.source.fsPath));
  assert.equal(fs.readFileSync(f.main.fsPath, 'utf8'), 'const x: number = 1;');
  assert.deepEqual(f.clipboard, ['const lib = require("./Учебный модуль.ts");']);
});

test('cancelling either picker writes nothing and ignoring the toast never blocks Run', async t => {
  const f = fixture(t);
  const { window } = f.vscode;
  const { showOpenDialog, showWarningMessage } = window;
  window.showOpenDialog = async () => undefined;
  await f.add();
  window.showOpenDialog = showOpenDialog;
  window.showWarningMessage = async () => undefined;
  await f.add();
  assert.ok(!fs.existsSync(f.dest));
  window.showWarningMessage = showWarningMessage;
  window.showInformationMessage = () => new Promise(() => {});
  await f.add();
  assert.ok(fs.existsSync(f.dest));
  assert.deepEqual(f.clipboard, []);
});

test('a file created during confirmation cannot be overwritten', async t => {
  const f = fixture(t);
  f.vscode.window.showWarningMessage = async (_, options, confirm) => {
    fs.writeFileSync(f.dest, 'my work');
    return confirm;
  };
  await assert.rejects(f.add(), /уже есть/);
  assert.equal(fs.readFileSync(f.dest, 'utf8'), 'my work');
  assert.deepEqual(f.clipboard, []);
});

test('untrusted, remote, changed and forged selections cannot copy a file', async t => {
  const f = fixture(t);
  f.vscode.workspace.isTrusted = false;
  await assert.rejects(f.add(), /доверенной/);
  f.vscode.workspace.isTrusted = true;
  f.source.authority = 'remote';
  await assert.rejects(f.add(), /компьютере/);
  delete f.source.authority;
  f.vscode.window.showWarningMessage = async (_, options, confirm) => {
    fs.appendFileSync(f.source.fsPath, 'throw Error()');
    return confirm;
  };
  await assert.rejects(f.add(), /изменились/);
  f.vscode.window.showWarningMessage = async (_, options, confirm) => {
    f.vscode.workspace.isTrusted = false;
    return confirm;
  };
  await assert.rejects(f.add(), /доверенной/);
  assert.ok(!fs.existsSync(f.dest));
  for (const [app, file] of [['app.js', 'bad.ts'], ['app.ts', 'bad.d.ts'], ['app.cpp', 'bad.js'], ['app.js', 'bad#.js']]) {
    const invalid = fixture(t, app, file);
    await assert.rejects(invalid.add(), /расширением|имени/);
    assert.ok(!fs.existsSync(invalid.dest));
  }
});

test('a JS project with type module uses import, plain CommonJS uses require', async t => {
  for (const type of ['module', 'commonjs']) {
    const f = fixture(t);
    fs.writeFileSync(path.join(f.root, 'package.json'), JSON.stringify({ type }));
    await f.add();
    assert.match(f.clipboard[0], type === 'module' ? /^import / : /^const lib = require/);
  }
});

const python = process.env.XY_TEST_PYTHON;
const node = process.env.XY_TEST_NODE || process.execPath;
const compiler = process.env.XY_TEST_CPP;
const cases = [
  ['main.js', 'numbers.js', 'module.exports = { value: 42 };', 'console.log(lib.value);'],
  ['main.js', 'numbers.mjs', 'export const value = 42;', 'export {};\nconsole.log(lib.value);'],
  ['main.cjs', 'numbers.cjs', 'exports.value = 42;', 'console.log(lib.value);'],
  ['main.mjs', 'numbers.mjs', 'export const value = 42;', 'console.log(lib.value);'],
  ['main.ts', 'числа урока.ts', 'export const value: number = 42;', 'const n: number = lib.value;\nconsole.log(n);'],
  ['main.cpp', 'числа урока.hpp', 'constexpr int value = 42;', '#include <cstdio>\nint main(){ std::printf("%d\\n", value); }'],
];
for (const [program, library, code, initial] of cases) {
  const cpp = program.endsWith('.cpp');
  test('school runner loads ' + library + ' from ' + program, { skip: !python || (cpp && !compiler) }, async t => {
    const f = fixture(t, program, library, code, initial);
    await f.add();
    assert.equal(fs.readFileSync(f.main.fsPath, 'utf8'), initial);
    assert.equal(f.clipboard.length, 1);
    // Simulate the student pasting the offered line and pressing Run.
    fs.writeFileSync(f.main.fsPath, f.clipboard[0] + '\n' + initial);
    const result = execFileSync(python, [
      '-I', '-B', '-X', 'utf8', '-u', path.join(__dirname, '..', 'extension', 'school_runner.py'),
    ], {
      env: { ...environment(), XY_LIGHT_SOURCE: f.main.fsPath, XY_LIGHT_NODE: node,
        XY_LIGHT_CPP: compiler || '', XY_LIGHT_BUILD: f.root },
      cwd: f.root, windowsHide: true, timeout: 30000, encoding: 'utf8',
    });
    assert.match(result, /^42\r?$/m);
  });
}
