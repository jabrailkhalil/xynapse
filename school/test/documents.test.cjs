'use strict';

// node --test school/test/documents.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const files = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDocuments } = require('../extension/documents');

function setup(t) {
  const parent = path.resolve(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'xynapse-docs-'));
  const portable = path.join(root, 'Школа 7А & класс');
  const projects = path.join(portable, 'Projects');
  const home = path.join(root, 'home');
  const previous = process.env.VSCODE_PORTABLE;
  process.env.VSCODE_PORTABLE = portable;
  t.mock.method(os, 'homedir', () => home);
  const context = { subscriptions: [] };
  t.after(() => {
    for (const sub of context.subscriptions) sub.dispose();
    if (previous === undefined) delete process.env.VSCODE_PORTABLE;
    else process.env.VSCODE_PORTABLE = previous;
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^xynapse-docs-[a-zA-Z0-9]{6}$/);
    fs.rmSync(root, { force: true, recursive: true });
  });

  return { root, projects, home, ...createWindow(context), newWindow: () => createWindow(context) };
}

function createWindow(context) {
  const callbacks = {};
  const register = name => fn => {
    callbacks[name] = fn;
    return { dispose() { delete callbacks[name]; } };
  };
  const Uri = { file: fsPath => ({ scheme: 'file', fsPath, authority: '' }) };
  class TabInputText {
    constructor(uri) { this.uri = uri; }
  }
  const tabs = [];
  const docs = [];
  const calls = [];
  const warnings = [];
  let serial = 0;
  function textDocument(uri, languageId, text) {
    const doc = {
      uri, languageId, isDirty: false, isClosed: false, version: 1,
      getText() { return text; },
      edit(value) { text = value; this.isDirty = true; this.version++; },
    };
    docs.push(doc);
    return doc;
  }
  function close(doc) {
    doc.isClosed = true;
    docs.splice(docs.indexOf(doc), 1);
    const index = tabs.findIndex(tab => tab.input.uri === doc.uri);
    if (index >= 0) tabs.splice(index, 1);
    callbacks.close(doc);
  }
  const window = {
    tabGroups: { all: [{ tabs, viewColumn: 1 }] },
    onDidChangeActiveTextEditor: register('activate'),
    async showTextDocument(document, opts) {
      assert.equal(opts.preview, false);
      assert.equal(document.isClosed, false);
      const { tabs } = this.tabGroups.all[(opts.viewColumn || 1) - 1];
      if (!tabs.some(tab => tab.input.uri === document.uri)) {
        tabs.push({ input: new TabInputText(document.uri) });
      }
      this.activeTextEditor = { document, viewColumn: opts.viewColumn || 1 };
      callbacks.activate(this.activeTextEditor);
    },
    showWarningMessage(message) { warnings.push(message); },
    async showOpenDialog(opts) {
      assert.equal(opts.canSelectMany, false);
      return this.selection;
    },
  };
  const workspace = {
    isTrusted: true, textDocuments: docs,
    onDidCloseTextDocument: register('close'),
    async openTextDocument(input) {
      if (input.scheme === 'file') {
        return textDocument(input, 'plaintext', fs.readFileSync(input.fsPath, 'utf8'));
      }
      assert.equal(input.scheme, undefined);
      return textDocument({ scheme: 'untitled', fsPath: 'Untitled-' + ++serial }, input.language, '');
    },
    async saveAs(uri) { calls.push(['saveAs', uri]); },
    async save(uri) {
      calls.push(['save', uri]);
      const doc = docs.find(item => item.uri === uri);
      fs.writeFileSync(uri.fsPath, doc.getText());
      doc.isDirty = false;
      return uri;
    },
  };
  const languages = {
    async setTextDocumentLanguage(doc, id) {
      assert.equal(doc.uri.scheme, 'untitled');
      assert.ok(!doc.isDirty || doc.version === 1);
      assert.equal(doc.getText(), '');
      callbacks.close(doc);
      doc.languageId = id;
      return doc;
    },
  };
  const commands = {
    async executeCommand(name, source, target) {
      assert.equal(name, 'xynapseLight.saveDraft');
      const doc = window.activeTextEditor.document;
      assert.equal(source, doc.uri);
      assert.equal(target.scheme, 'file');
      assert.deepEqual(fs.readFileSync(target.fsPath), Buffer.from((target.fsPath.endsWith('.kum') ? '\uFEFF' : '') + doc.getText(), 'utf8'));
      calls.push([name, source, target]);
      close(doc);
      await window.showTextDocument(await workspace.openTextDocument(target), { preview: false });
      return target;
    },
  };
  const env = {};
  const api = createDocuments({ workspace, window, Uri, languages, commands, env, TabInputText }, context);
  return { Uri, docs, workspace, window, api, calls, commands, warnings, env, close, TabInputText };
}

test('one clean editor for seven languages, no startup I/O, first run of empty Python needs no picker', async t => {
  const { root, projects, docs, api, calls } = setup(t);
  const first = await api.newFile('python');
  assert.equal(first.isDirty, false);
  assert.equal(first.getText(), '');
  for (const track of ['javascript', 'cpp', 'html', 'sql', 'typescript', 'kumir', 'python']) {
    assert.equal(api.trackOf(await api.selectLanguage(track)), track);
    assert.equal(docs.length, 1);
  }
  assert.deepEqual(fs.readdirSync(root), []);
  const saved = await api.prepareRun();
  assert.equal(saved.fsPath, path.join(projects, 'main.py'));
  assert.equal(fs.statSync(saved.fsPath).size, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'xynapseLight.saveDraft');
  assert.equal(await api.prepareRun(), saved);
  assert.equal(calls.length, 1);
});

test('a fresh empty buffer flagged dirty by the Windows extension host can be reused', async t => {
  const { docs, api } = setup(t);
  const first = await api.newFile('python');
  first.isDirty = true;
  assert.equal(await api.selectLanguage('cpp'), first);
  assert.equal(docs.length, 1);
  first.edit('int main() {}');
  first.edit('');
  assert.notEqual(await api.newFile('html'), first);
  assert.equal(docs.length, 2);
});

test('filled drafts retain their text, return to their own language and get unique paths', async t => {
  const { api, docs, projects, window } = setup(t);
  const py = await api.newFile('python');
  py.edit('print("Привет!")\r\n');
  const js = await api.selectLanguage('javascript');
  assert.equal(js.getText(), '');
  js.edit('console.log(42)');
  assert.equal(await api.selectLanguage('python'), py);
  assert.equal(py.getText(), 'print("Привет!")\r\n');
  assert.equal(await api.selectLanguage('javascript'), js);
  assert.equal(await api.selectLanguage('python'), py);
  assert.equal(docs.length, 2);
  assert.equal(fs.existsSync(projects), false);

  fs.mkdirSync(projects, { recursive: true });
  const old = path.join(projects, 'main.py');
  fs.writeFileSync(old, 'Прежний текст');
  const saved = await api.save();
  assert.equal(path.basename(saved.fsPath), 'main-2.py');
  assert.equal(fs.readFileSync(old, 'utf8'), 'Прежний текст');
  const current = window.activeTextEditor.document;
  current.edit('print(123)');
  assert.equal(await api.selectLanguage('javascript'), js);
  assert.equal(await api.selectLanguage('python'), current);
  assert.equal(current.uri, saved);
  assert.equal(current.getText(), 'print(123)');
  assert.equal(await api.prepareRun(), saved);
  assert.equal(fs.readFileSync(saved.fsPath, 'utf8'), 'print(123)');
  assert.equal(fs.readFileSync(old, 'utf8'), 'Прежний текст');
});

test('trusted workspace, independent file names and rapid actions never overwrite old files', async t => {
  const { root, Uri, workspace, api, projects } = setup(t);
  workspace.workspaceFolders = [{ uri: Uri.file(root) }];
  await Promise.all([api.newFile('python'), api.selectLanguage('typescript'), api.selectLanguage('sql')]);
  const [first, repeated] = await Promise.all([api.save(), api.prepareRun()]);
  assert.equal(first.fsPath, path.join(root, 'query.sql'));
  assert.equal(first.fsPath, repeated.fsPath);
  for (const [id, ext] of [['html', '.html'], ['cpp', '.cpp'], ['javascript', '.js'], ['typescript', '.ts'], ['kumir', '.kum']]) {
    const doc = await api.newFile(id);
    doc.edit('текст');
    const saved = await api.prepareRun();
    assert.equal(path.basename(saved.fsPath), id === 'html' ? 'index.html' : 'main' + ext);
    assert.equal(path.dirname(saved.fsPath), root);
  }
  assert.equal(fs.existsSync(projects), false);
});

test('a restricted folder permits typing but never upgrades trust when Run is pressed', async t => {
  const { root, workspace, api, calls, Uri, warnings } = setup(t);
  workspace.isTrusted = false;
  workspace.workspaceFolders = [{ uri: Uri.file(root) }];
  const py = await api.newFile('python');
  py.edit('print(1)');
  assert.equal(await api.prepareRun(), undefined);
  assert.match(warnings[0], /ограниченном/);
  assert.equal(calls.length, 0);
  assert.equal(await api.save(), undefined);
  assert.equal(await api.saveAs(), undefined);
  assert.deepEqual(calls.map(c => c[0]), ['saveAs', 'saveAs']);
  assert.deepEqual(fs.readdirSync(root), []);
  assert.equal(py.getText(), 'print(1)');
  assert.equal(py.isClosed, false);
});

test('standalone Run saves and returns the original file with no permission command', async t => {
  const { api, commands, window, root, Uri, calls, warnings } = setup(t);
  const file = Uri.file(path.join(root, 'Программа.py'));
  fs.writeFileSync(file.fsPath, 'print(1)');
  window.selection = [file];
  const doc = await api.open();
  doc.edit('print(2)');
  commands.executeCommand = async id => assert.fail('Unexpected command ' + id);
  assert.equal(await api.prepareRun(), file);
  assert.equal(fs.readFileSync(file.fsPath, 'utf8'), 'print(2)');
  assert.equal(await api.prepareRun(), file);
  assert.deepEqual(calls, [['save', file]]);
  assert.deepEqual(warnings, []);
});

test('an explicitly restricted window never grants itself trust, saves edits or launches code', async t => {
  const { api, commands, workspace, window, root, Uri, warnings, calls } = setup(t);
  const file = Uri.file(path.join(root, 'main.py'));
  fs.writeFileSync(file.fsPath, 'print(1)');
  workspace.isTrusted = false;
  window.selection = [file];
  const doc = await api.open();
  doc.edit('print(2)');
  commands.executeCommand = async id => assert.fail('Unexpected command ' + id);
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(fs.readFileSync(file.fsPath, 'utf8'), 'print(1)');
  assert.equal(doc.getText(), 'print(2)');
  assert.equal(doc.isDirty, true);
  assert.equal(calls.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(workspace.isTrusted, false);
});

test('restricted remote or saved workspaces offer management only, without retrying Run', async t => {
  const { api, root, workspace, window, commands, Uri, env } = setup(t);
  workspace.isTrusted = false;
  const draft = await api.newFile('python');
  draft.edit('print(1)');
  const actions = [];
  window.showWarningMessage = async (_, options, button) => {
    assert.equal(options.modal, true);
    return button;
  };
  commands.executeCommand = async id => { actions.push(id); };
  workspace.workspaceFile = Uri.file(path.join(root, 'empty.code-workspace'));
  assert.equal(await api.prepareRun(), undefined);
  workspace.workspaceFile = undefined;
  env.remoteName = 'remote';
  assert.equal(await api.prepareRun(), undefined);
  assert.deepEqual(actions, ['workbench.trust.manage', 'workbench.trust.manage']);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('read-only destinations fall back safely without creating empty files at startup', async t => {
  const { workspace, root, api, calls, home } = setup(t);
  const original = files.writeFile;
  workspace.workspaceFolders = [{ uri: { scheme: 'file', fsPath: root } }];
  t.mock.method(files, 'writeFile', (target, ...args) => {
    if (target.startsWith(home)) return original(target, ...args);
    throw Object.assign(new Error('read only'), { code: 'EROFS' });
  });
  const draft = await api.newFile('cpp');
  assert.deepEqual(fs.readdirSync(root), []);
  draft.edit('int main() {}');
  const saved = await api.save();
  assert.equal(saved.fsPath, path.join(home, 'Documents', 'Xynapse Light', 'main.cpp'));
  assert.equal(calls[0][0], 'xynapseLight.saveDraft');
});

test('mid-write edit keeps the draft open and prevents launching stale code', async t => {
  const { api, warnings, calls, projects } = setup(t);
  const doc = await api.newFile('python');
  doc.edit('old');
  const original = files.writeFile;
  t.mock.method(files, 'writeFile', async (...args) => {
    await original(...args);
    doc.edit('new');
  });
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(calls.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(doc.isClosed, false);
  assert.equal(doc.getText(), 'new');
  assert.equal(fs.readFileSync(path.join(projects, 'main.py'), 'utf8'), 'old');
});

test('aborted tab replacement and failed writes retain work and do not start a program', async t => {
  const { api, commands, warnings } = setup(t);
  const doc = await api.newFile('html');
  doc.edit('<p>Школа</p>');
  commands.executeCommand = async () => undefined;
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(warnings.length, 1);
  assert.equal(doc.isClosed, false);
  t.mock.method(files, 'writeFile', async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
  await assert.rejects(api.prepareRun(), /закончилось место/);
  assert.equal(doc.getText(), '<p>Школа</p>');
  assert.equal(doc.isClosed, false);
});

test('open, Save As, cancellations, unsupported files and trust changes use the native resource', async t => {
  const { workspace, window, api, root, Uri } = setup(t);
  const target = Uri.file(path.join(root, 'урок.CXX'));
  fs.writeFileSync(target.fsPath, 'int main() {}');
  assert.equal(await api.open(), undefined);
  window.selection = [target];
  const doc = await api.open();
  assert.equal(api.trackOf(doc), 'cpp');
  assert.equal(await api.prepareRun(), target);
  doc.edit('int main() { return 1; }');
  workspace.save = async () => undefined;
  assert.equal(await api.prepareRun(), undefined);
  workspace.saveAs = async () => { throw Object.assign(new Error(), { name: 'Canceled' }); };
  assert.equal(await api.saveAs(), undefined);
  const copy = Uri.file(path.join(root, 'копия.cpp'));
  workspace.saveAs = async () => copy;
  assert.equal(await api.saveAs(), copy);
  workspace.save = async () => { workspace.isTrusted = false; return target; };
  assert.equal(await api.prepareRun(), undefined);
  workspace.isTrusted = true;
  window.selection = [{ scheme: 'file', authority: 'server', fsPath: target.fsPath }];
  await assert.rejects(api.open(), /компьютере/);
  const other = Uri.file(path.join(root, 'other.SVG'));
  fs.writeFileSync(other.fsPath, '');
  window.selection = [other];
  assert.equal(api.trackOf(await api.open()), undefined);
  await assert.rejects(api.prepareRun(), /Откройте программу/);
  await assert.rejects(api.newFile('../invalid'), /Выберите язык/);
  for (const [ext, id] of [['MJS', 'javascript'], ['cjs', 'javascript'], ['cc', 'cpp'], ['htm', 'html'], ['KUM', 'kumir']]) {
    assert.equal(api.trackOf({ uri: Uri.file(path.join(root, 'test.' + ext)) }), id);
  }
});

test('workspace change and unavailable drives never silently save or run another tab', async t => {
  const { api, workspace, window, Uri, root, warnings, calls } = setup(t);
  const draft = await api.newFile('python');
  draft.edit('print("original")');
  const occupied = Uri.file(path.join(root, 'second.py'));
  fs.writeFileSync(occupied.fsPath, 'print("second")');
  const other = await workspace.openTextDocument(occupied);
  const original = files.writeFile;
  t.mock.method(files, 'writeFile', async (...args) => {
    await original(...args);
    await window.showTextDocument(other, { preview: false });
  });
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(calls.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(draft.isClosed, false);
  assert.equal(draft.getText(), 'print("original")');
  assert.equal(fs.readFileSync(occupied.fsPath, 'utf8'), 'print("second")');
  await window.showTextDocument(draft, { preview: false });
  t.mock.method(files, 'mkdir', async () => { throw Object.assign(new Error(), { code: 'EROFS' }); });
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'saveAs');
  assert.equal(draft.isClosed, false);
});

test('closing a second Python tab returns the language selector to the earlier unsaved work', async t => {
  const { api, docs, close, root } = setup(t);
  const first = await api.newFile('python');
  first.edit('print("Учебник")');
  const second = await api.newFile('python');
  second.edit('print("Тетрадь")');
  const sql = await api.selectLanguage('sql');
  sql.edit('SELECT 1');
  assert.equal(await api.selectLanguage('python'), second);
  assert.equal(await api.selectLanguage('sql'), sql);
  close(second);
  assert.equal(await api.selectLanguage('python'), first);
  assert.equal(first.getText(), 'print("Учебник")');
  assert.equal(sql.getText(), 'SELECT 1');
  assert.equal(docs.length, 2);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('a pending restored tab in a split group takes priority over a cached closed file', async t => {
  const { api, window, root, Uri, TabInputText } = setup(t);
  const cached = Uri.file(path.join(root, 'Закрытый.py'));
  fs.writeFileSync(cached.fsPath, 'print(4)');
  window.selection = [cached];
  await api.open();
  const js = await api.selectLanguage('javascript');
  js.edit('console.log(1)');
  const lesson = Uri.file(path.join(root, 'Задание №1.py'));
  fs.writeFileSync(lesson.fsPath, 'print(5)');
  window.tabGroups.all[0].tabs.shift();
  window.tabGroups.all.push({ tabs: [{ input: new TabInputText(lesson) }], viewColumn: 2 });
  const restored = await api.selectLanguage('python');
  assert.equal(restored.uri, lesson);
  assert.equal(restored.getText(), 'print(5)');
  assert.equal(window.activeTextEditor.viewColumn, 2);
  assert.deepEqual(window.tabGroups.all.map(group => group.tabs.length), [1, 1]);
});

test('a removed drive behind an unloaded Python tab does not block creating a new draft', async t => {
  const { api, root, Uri, window, TabInputText } = setup(t);
  const js = await api.newFile('javascript');
  js.edit('console.log(5)');
  const missing = Uri.file(path.join(root, 'Нет флешки', '8Б.py'));
  window.tabGroups.all[0].tabs.push({ input: new TabInputText(missing) });
  const fresh = await api.selectLanguage('python');
  assert.equal(fresh.uri.scheme, 'untitled');
  assert.equal(api.trackOf(fresh), 'python');
  assert.equal(js.getText(), 'console.log(5)');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('a Run that required Save As cannot run Python as JavaScript by mistake', async t => {
  const { api, window, workspace, root, Uri } = setup(t);
  const draft = await workspace.openTextDocument({ language: 'python' });
  draft.edit('print("Привет")');
  await window.showTextDocument(draft, { preview: false });
  const target = Uri.file(path.join(root, 'Копия.js'));
  workspace.saveAs = async () => {
    fs.writeFileSync(target.fsPath, draft.getText(), { flag: 'wx' });
    return target;
  };
  await assert.rejects(api.prepareRun(), /расширением выбранного языка/);
  assert.equal(fs.readFileSync(target.fsPath, 'utf8'), draft.getText());
});

test('closing a file while a native save is pending aborts that Run', async t => {
  const { api, window, workspace, root, Uri, close } = setup(t);
  const original = Uri.file(path.join(root, 'Сочинение.py'));
  fs.writeFileSync(original.fsPath, 'print(1)');
  window.selection = [original];
  const doc = await api.open();
  doc.edit('print(2)');
  const nativeSave = workspace.save.bind(workspace);
  workspace.save = async uri => {
    const saved = await nativeSave(uri);
    close(doc);
    const second = Uri.file(path.join(root, 'Второй.py'));
    fs.writeFileSync(second.fsPath, 'print(3)');
    await window.showTextDocument(await workspace.openTextDocument(second), { preview: false });
    return saved;
  };
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(fs.readFileSync(original.fsPath, 'utf8'), 'print(2)');
  assert.equal(window.activeTextEditor.document.getText(), 'print(3)');
});

test('independent windows reserve distinct UTF-8 files at the same time on a portable profile', async t => {
  const { newWindow, projects } = setup(t);
  fs.mkdirSync(projects, { recursive: true });
  const old = path.join(projects, 'main.py');
  fs.writeFileSync(old, 'Предыдущая работа');
  const windows = Array.from({ length: 8 }, newWindow);
  const sources = windows.map((_, n) => 'print("Привет, класс ' + n + ' 🐍")\r\n');
  await Promise.all(windows.map(async ({ api }, n) => {
    (await api.newFile('python')).edit(sources[n]);
  }));
  const runs = await Promise.all(windows.map(({ api }) => api.prepareRun()));
  assert.equal(new Set(runs.map(uri => uri.fsPath)).size, windows.length);
  for (const [n, { fsPath }] of runs.entries()) {
    assert.equal(path.dirname(fsPath), projects);
    assert.deepEqual(fs.readFileSync(fsPath), Buffer.from(sources[n]));
  }
  assert.equal(fs.readFileSync(old, 'utf8'), 'Предыдущая работа');
  assert.equal(fs.readdirSync(projects).length, windows.length + 1);
});

test('a path-bound untitled editor reserves its name even before it exists on disk', async t => {
  const { api, workspace, projects, window, TabInputText } = setup(t);
  const untouched = await workspace.openTextDocument({ language: 'python' });
  untouched.uri.fsPath = path.join(projects, process.platform === 'win32' ? 'MAIN.PY' : 'main.py');
  untouched.edit('# не сохранять');
  const waiting = { scheme: 'untitled', fsPath: path.join(projects, 'main-2.py') };
  window.tabGroups.all[0].tabs.push({ input: new TabInputText(waiting) });
  const doc = await api.newFile('python');
  doc.edit('print("мой код")');
  assert.equal((await api.save()).fsPath, path.join(projects, 'main-3.py'));
  assert.equal(fs.existsSync(untouched.uri.fsPath), false);
  assert.equal(fs.existsSync(waiting.fsPath), false);
  assert.equal(untouched.getText(), '# не сохранять');
  assert.equal(untouched.isClosed, false);
});

test('blocked Projects folder and removed drive fall back to the same usable location as the terminal', async t => {
  const { api, workspace, projects, home, Uri, root } = setup(t);
  workspace.workspaceFolders = [{ uri: Uri.file(path.join(root, 'Извлечённая флешка')) }];
  fs.mkdirSync(path.dirname(projects), { recursive: true });
  fs.writeFileSync(projects, 'Не трогать');
  const doc = await api.newFile('sql');
  doc.edit('SELECT 2');
  const expected = path.join(home, 'Documents', 'Xynapse Light');
  assert.equal(await api.terminalFolder(), expected);
  const saved = await api.prepareRun();
  assert.equal(saved.fsPath, path.join(expected, 'query.sql'));
  assert.equal(fs.readFileSync(saved.fsPath, 'utf8'), doc.getText());
  assert.equal(fs.readFileSync(projects, 'utf8'), 'Не трогать');
  assert.equal(fs.existsSync(workspace.workspaceFolders[0].uri.fsPath), false);
});

test('denied saves, edits during save and cancelled retries keep work in the original file tab', async t => {
  const { api, window, workspace, root, Uri } = setup(t);
  const folder = path.join(root, 'Съёмный диск (9 А) #1 % &');
  fs.mkdirSync(folder);
  const target = Uri.file(path.join(folder, 'решение 1.С++.cxx'));
  fs.writeFileSync(target.fsPath, 'int main() {}');
  window.selection = [target];
  const doc = await api.open();
  assert.equal(await api.terminalFolder(), folder);
  doc.edit('int main() {return 1;}');
  const save = workspace.save.bind(workspace);
  workspace.save = async () => { throw Object.assign(new Error('access'), { code: 'EACCES' }); };
  await assert.rejects(api.prepareRun(), { code: 'EACCES' });
  workspace.save = async () => { throw Object.assign(new Error(), { name: 'CancellationError' }); };
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(doc.isDirty, true);
  assert.equal(doc.getText(), 'int main() {return 1;}');
  assert.equal(fs.readFileSync(target.fsPath, 'utf8'), 'int main() {}');
  workspace.save = async uri => {
    await save(uri);
    doc.edit('int main() {return 2;}');
    return uri;
  };
  assert.equal(await api.prepareRun(), undefined);
  assert.equal(doc.isDirty, true);
  workspace.save = save;
  assert.equal(await api.prepareRun(), target);
  assert.equal(fs.readFileSync(target.fsPath, 'utf8'), 'int main() {return 2;}');
});
