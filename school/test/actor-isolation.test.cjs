'use strict';

// node --test school/test/actor-isolation.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createActors } = require('../extension/actors');
const { emptyField, serializeField, parseField } = require('../extension/kumir_field');

function fixture(t) {
  const parent = path.resolve(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'xy-actor-test-'));
  const uri = (name, scheme = 'file') => {
    const fsPath = scheme === 'file' ? path.join(root, name) : name;
    return { scheme, fsPath, toString: () => scheme + ':' + fsPath };
  };
  const errors = [], data = new Map();
  let view, receive, changed, last;
  const disposable = () => ({ dispose() {} });
  const context = {
    subscriptions: [],
    workspaceState: {
      get(key, fallback) { return data.get(key) ?? fallback; },
      async update(key, value) { data.set(key, structuredClone(value)); }
    }
  };
  const workspace = {
    textDocuments: [],
    onDidChangeTextDocument(fn) { changed = fn; return disposable(); },
    onDidCloseTextDocument: disposable
  };
  const window = {
    visibleTextEditors: [],
    createTextEditorDecorationType: disposable,
    createWebviewPanel() {
      view = {
        visible: true, onDidDispose(fn) { this.dispose = fn; },
        webview: {
          asWebviewUri: value => value, postMessage(message) { last = structuredClone(message); },
          onDidReceiveMessage(fn) { receive = fn; }
        }
      };
      return view;
    },
    showErrorMessage(text) { errors.push(text); }
  };
  const vscode = {
    workspace, window, Uri: { joinPath: (_, file) => file }, ViewColumn: { One: 1, Beside: 2 },
    commands: { async executeCommand() {} }, ThemeColor: class {}
  };
  const api = createActors(vscode, context, {});
  function activate(name, scheme = 'file', isDirty = false) {
    const doc = {
      uri: uri(name, scheme), version: 1, lineCount: 1, languageId: 'kumir', isClosed: false, isDirty,
      lineAt() { return { text: 'использовать Робот', lineNumber: 0 }; }
    };
    workspace.textDocuments.push(doc);
    window.activeTextEditor = { document: doc, viewColumn: 1, setDecorations() {} };
    window.visibleTextEditors = [window.activeTextEditor];
    api.sync(doc);
    return doc;
  }
  async function editField(x, documentId = last.documentId) {
    receive({ type: 'change', documentId, field: { ...last.field, x } });
    await new Promise(resolve => setImmediate(resolve)); // drain the webview message queue
    await api.show();
  }
  t.after(() => {
    for (const item of context.subscriptions) item.dispose();
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^xy-actor-test-[a-zA-Z0-9]{6}$/);
    fs.rmSync(root, { force: true, recursive: true });
    assert.deepEqual(errors, []);
  });
  return {
    api, activate, editField, uri, window,
    state: () => last,
    closePanel: () => view.dispose(),
    editProgram(doc) { doc.version++; changed({ document: doc, contentChanges: [{}] }); },
    recovery: () => data.get('kumirFields')
  };
}

test('reopening a dirty .fil after choosing Save uses the newly written bytes and digest', async t => {
  const f = fixture(t);
  const field = f.uri('Поле 7А.fil');
  fs.writeFileSync(field.fsPath, serializeField(emptyField()));
  f.activate('robot.kum');
  await f.api.open(field);
  let prompts = 0;
  f.window.showWarningMessage = async () => { prompts++; return 'Сохранить'; };
  for (const x of [9, 3]) {
    await f.editField(x);
    assert.equal(f.state().dirty, true);
    await f.api.open(field);
    assert.equal(parseField(fs.readFileSync(field.fsPath)).x, x);
    assert.equal(f.state().field.x, x);
    assert.equal(f.state().dirty, false);
  }
  assert.equal(prompts, 2);
});

test('untitled programs have distinct fields and saving moves only the matching recovery entry', async t => {
  const f = fixture(t);
  const first = f.activate('Untitled-1', 'untitled', true);
  await f.api.show();
  await f.editField(8);
  f.closePanel();
  f.activate('Untitled-2', 'untitled', true);
  await f.api.show();
  assert.deepEqual(f.state().field, emptyField());
  assert.equal(f.state().dirty, false);
  await f.editField(7);
  const saved = f.activate('main.kum');
  first.isClosed = true;
  f.api.rebind(first, saved.uri);
  assert.equal(f.state().field.x, 8);
  assert.equal(f.state().dirty, true);
  assert.deepEqual(f.recovery().map(entry => entry.field.x).sort(), [7, 8]);
  f.closePanel();
  f.activate('Untitled-1', 'untitled', true);
  await f.api.show();
  assert.deepEqual(f.state().field, emptyField());
});

test('editing a running program suppresses its stale trace, but the next run still works', async t => {
  const f = fixture(t);
  const doc = f.activate('main.kum');
  const trace = { actor: 'robot', steps: [[1, 2, false, 1]], paths: [], labels: [] };
  for (const edit of [true, false]) {
    const job = await f.api.start(doc, doc.uri);
    try {
      assert.equal(f.state().running, true);
      if (edit) f.editProgram(doc);
      const file = path.join(job.directory, 'result.json');
      fs.writeFileSync(file + '.tmp', JSON.stringify(trace));
      fs.renameSync(file + '.tmp', file);
    } finally {
      job.dispose(); // closing the terminal can precede the filesystem event
    }
    assert.equal(f.state().running, false);
    assert.deepEqual(f.state().result, edit ? null : trace);
  }
});

test('a queued field change from the previous tab cannot overwrite the current file', async t => {
  const f = fixture(t);
  f.activate('first.kum');
  await f.api.show();
  const previous = f.state().documentId;
  f.activate('other.kum');
  assert.notEqual(f.state().documentId, previous);
  await f.editField(9, previous);
  assert.deepEqual(f.state().field, emptyField());
  assert.equal(f.state().dirty, false);
  await f.editField(7);
  assert.equal(f.state().field.x, 7);
});
