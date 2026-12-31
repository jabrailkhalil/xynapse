'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { renderActors } = require('./actor-view');
const { actorJob } = require('./actor-job');
const { parseField, serializeField, normalizeField, emptyField } = require('./kumir_field');

const actors = { none: 'Без исполнителя', robot: 'Робот', turtle: 'Черепаха', draftsman: 'Чертёжник' };
const directive = /^(\s*использовать\s+)(робот|черепаха|черт[её]жник)(?=\s*(?:[|#]|$))/i;
const idFor = text => /^робот$/i.test(text) ? 'robot' : /^черепаха$/i.test(text) ? 'turtle' : 'draftsman';
function declaration(doc) {
  for (let i = 0; i < Math.min(doc.lineCount, 400); i++) {
    const row = doc.lineAt(i);
    const line = row.text;
    if (/^\s*(алг|нач)(?:\s|$)/i.test(line)) break;
    if (line.length > 4096) continue;
    const match = line.match(directive);
    if (match) return { actor: idFor(match[2]), row, start: match[1].length, length: match[2].length };
  }
  return { actor: 'none' };
}
function localField(uri) {
  if (!uri || uri.scheme !== 'file' || uri.authority || !path.isAbsolute(uri.fsPath) ||
      /^[\\/]{2}/.test(uri.fsPath) || !/\.fil$/i.test(uri.fsPath) ||
      (process.platform === 'win32' && uri.fsPath.slice(2).includes(':'))) {
    throw Error('Выберите локальный файл обстановки Робота с расширением .fil.');
  }
  return uri.fsPath;
}
const digest = data => createHash('sha256').update(data).digest('hex');
async function readField(uri) {
  const file = localField(uri);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Нужен обычный файл .fil размером до 2 МБ.');
  const bytes = await fs.readFile(file);
  return { field: parseField(bytes), uri, digest: digest(bytes), dirty: false, name: path.basename(file) };
}
async function writeField(uri, field, previous) {
  const file = localField(uri);
  const bytes = Buffer.from(serializeField(field), 'utf8');
  const status = await fs.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (status && (!status.isFile() || status.size > 2 * 1024 * 1024)) {
    throw Error('Выберите другое имя для обстановки.');
  }
  if (previous && (!status || digest(await fs.readFile(file)) !== previous)) {
    throw Error('Обстановка изменилась на диске. Сохраните копию под другим именем.');
  }
  const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
  const handle = await fs.open(tmp, 'wx', status ? status.mode & 0o777 : 0o666);
  try {
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    if (status) {
      const now = await fs.lstat(file);
      if (!now.isFile() || status.dev !== now.dev || status.ino !== now.ino ||
          status.mtimeMs !== now.mtimeMs || status.size !== now.size ||
          (previous && digest(await fs.readFile(file)) !== previous)) {
        throw Error('Обстановка изменилась на диске. Сохраните копию под другим именем.');
      }
      await fs.rename(tmp, file);
    } else {
      // Publish a complete new field atomically. On a FAT USB drive there
      // are no hard links, so use an exclusive copy and await completion.
      try { await fs.link(tmp, file); }
      catch (error) {
        if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL'].includes(error.code)) throw error;
        await fs.copyFile(tmp, file, fs.constants.COPYFILE_EXCL);
      }
    }
  } finally { await fs.unlink(tmp).catch(() => {}); }
  return { uri, digest: digest(bytes), dirty: false, name: path.basename(file) };
}

function createActors(vscode, context, actions) {
  const { window, workspace, commands, Range, Uri, ViewColumn } = vscode;
  const states = new WeakMap();
  const history = context.workspaceState;
  const mark = window.createTextEditorDecorationType({
    isWholeLine: true, backgroundColor: new vscode.ThemeColor('editor.stackFrameHighlightBackground')
  });
  let bound, panel, timer, lazySync;
  let sequence = 0;
  let chain = Promise.resolve();
  const isProgram = doc => doc && !doc.isClosed && ['file', 'untitled'].includes(doc.uri.scheme) &&
    (doc.languageId === 'kumir' || /\.kum$/i.test(doc.uri.fsPath));
  function key(uri) {
    if (uri.scheme === 'untitled') return 'draft-' + digest(uri.toString());
    const base = process.env.VSCODE_PORTABLE;
    const relative = base && path.relative(base, uri.fsPath);
    return digest(relative && !relative.startsWith('..') && !path.isAbsolute(relative) ?
      relative : uri.fsPath);
  }
  // Store a short recovery list locally. Never trust a stored filename as
  // permission to overwrite a file after reopening the editor.
  function storeState(state, oldKey) {
    clearTimeout(timer);
    if (!state || !state.touched) return;
    const id = key(state.doc.uri);
    const recent = history.get('kumirFields', []);
    const entry = { id, field: state.field, name: state.name, dirty: state.dirty };
    const list = [entry, ...recent.filter(row => row.id !== id && row.id !== oldKey)].slice(0, 5);
    while (list.length > 1 && JSON.stringify(list).length > 1500000) list.pop();
    void history.update('kumirFields', list).then(undefined, () => {});
  }
  function get(doc) {
    let state = states.get(doc);
    if (!state) {
      const id = key(doc.uri);
      const saved = history.get('kumirFields', []).find(row => row.id === id);
      state = { doc, documentId: ++sequence, actor: declaration(doc).actor, field: emptyField(), dirty: false, name: '',
        result: null, job: null, column: window.activeTextEditor?.viewColumn || ViewColumn.One };
      if (saved && (doc.uri.scheme !== 'untitled' || doc.isDirty)) {
        try {
          state.field = normalizeField(saved.field);
          state.name = saved.name || '';
          state.dirty = !!saved.dirty;
          state.touched = true;
        } catch { /* Invalid stored state must not prevent opening a program. */ }
      }
      states.set(doc, state);
    }
    return state;
  }
  function display(state = bound) {
    if (!state || !panel || state !== bound) return;
    const { actor, field, result, dirty, name, job } = state;
    panel.title = actors[actor] + (actor === 'robot' && dirty ? ' •' : '');
    void panel.webview.postMessage({ type: 'state', documentId: state.documentId, actor, field, result, dirty, name, running: !!job });
  }
  function clearMark() {
    for (const editor of window.visibleTextEditors) {
      if (isProgram(editor.document)) editor.setDecorations(mark, []);
    }
  }
  function bind(state) {
    if (bound !== state) {
      storeState(bound);
      clearMark();
      bound = state;
    }
  }
  function sync(doc) {
    if (!isProgram(doc)) {
      if (doc && panel && doc !== bound?.doc && ['file','untitled'].includes(doc.uri.scheme)) panel.dispose();
      return;
    }
    const state = get(doc);
    const selected = declaration(doc).actor;
    const changed = bound !== state || selected !== state.actor;
    if (window.activeTextEditor?.document === doc) state.column = window.activeTextEditor.viewColumn;
    if (selected !== state.actor) {
      state.actor = selected;
      state.result = null;
    }
    void commands.executeCommand('setContext', 'xynapseLight.actor', selected);
    if (!panel || !changed) return;
    if (selected === 'none') { panel.dispose(); return; }
    bind(state);
    display();
  }
  function rebind(doc, uri) {
    if (!doc || !uri || !states.has(doc) || !/\.kum$/i.test(uri.fsPath)) return;
    const next = workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
    if (!next || next === doc) return;
    const state = states.get(doc);
    const stale = doc.uri.scheme === 'untitled' ? key(doc.uri) : undefined;
    state.doc = next;
    states.set(next, state);
    storeState(state, stale);
    if (panel && window.activeTextEditor?.document === next) { bind(state); display(); }
  }
  async function focus(state) {
    if (!state || !isProgram(state.doc)) throw Error('Сначала откройте программу КуМир.');
    const visible = window.visibleTextEditors.find(editor => editor.document === state.doc);
    if (window.activeTextEditor === visible && visible) return visible;
    return window.showTextDocument(state.doc, { viewColumn: visible?.viewColumn || state.column, preview: false });
  }
  async function choose(id, explicit) {
    const active = window.activeTextEditor?.document;
    const state = explicit || (isProgram(active) && get(active));
    if (!state) return;
    if (!Object.hasOwn(actors, id)) {
      id = (await window.showQuickPick(Object.entries(actors).map(([id, label]) => ({ id, label })),
        { title: 'Исполнитель КуМир', placeHolder: 'Выберите исполнителя' }))?.id;
      if (!id) return;
    }
    if (state.job) throw Error('Сначала остановите программу.');
    const editor = await focus(state);
    const doc = editor.document;
    const old = declaration(doc);
    // The display label uses ё. Both official compilers require е in
    // the actual module name. Leave user text alone until the user selects it.
    const moduleName = id === 'draftsman' ? 'Чертежник' : actors[id];
    if (old.actor !== id || (id === 'draftsman' && old.row &&
        old.row.text.slice(old.start, old.start + old.length) !== moduleName)) {
      const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const ok = await editor.edit(edit => {
        if (!old.row) {
          edit.insert(new vscode.Position(0, 0), 'использовать ' + moduleName + eol);
        } else if (id === 'none') {
          const tail = old.row.text.slice(old.start + old.length);
          if (tail.trim()) edit.delete(new Range(old.row.lineNumber, 0, old.row.lineNumber, old.start + old.length));
          else edit.delete(old.row.rangeIncludingLineBreak);
        } else {
          edit.replace(new Range(old.row.lineNumber, old.start, old.row.lineNumber, old.start + old.length), moduleName);
        }
      });
      if (!ok) throw Error('Не удалось изменить строку «использовать». Проверьте доступ к файлу.');
      if (!old.row && doc.lineCount > 1) editor.selection = new vscode.Selection(1, 0, 1, 0);
      state.actor = id;
      state.result = null;
      clearMark();
    }
    sync(doc);
    if (id === 'none') { panel?.dispose(); return; }
    reveal(state);
    return state;
  }
  function reveal(state) {
    bind(state);
    if (!panel) {
      const view = window.createWebviewPanel('xynapseLight.actor', actors[state.actor],
        { viewColumn: ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [context.extensionUri] });
      panel = view;
      view.onDidDispose(() => {
        if (panel !== view) return;
        panel = undefined;
        storeState(bound);
        clearMark();
        bound = undefined;
      });
      view.webview.onDidReceiveMessage(message => {
        const owner = bound;
        chain = chain.then(() => {
          if (view === panel && owner === bound) return receive(owner, message);
        }).catch(error => {
          display();
          void window.showErrorMessage(error.message);
        });
      });
      view.webview.html = renderActors(view.webview, context.extensionUri, vscode, randomBytes(18).toString('base64'));
    } else if (!panel.visible) panel.reveal(panel.viewColumn || ViewColumn.Beside, true);
    display(state);
  }
  async function save(state, ask) {
    if (!state || state.actor !== 'robot') return false;
    let uri = state.uri;
    if (ask || !uri) {
      const source = state.doc.uri;
      const defaultUri = uri || (source.scheme === 'file' ?
        Uri.file(source.fsPath.replace(/\.kum$/i, '.fil')) : undefined);
      uri = await window.showSaveDialog({ title: 'Сохранить обстановку Робота', saveLabel: 'Сохранить',
        defaultUri, filters: { 'Обстановка Робота': ['fil'] } });
      if (!uri) return false;
    }
    const field = state.field;
    const metadata = await writeField(uri, field, uri.fsPath === state.uri?.fsPath ? state.digest : undefined);
    Object.assign(state, metadata, { touched: true, dirty: state.field !== field });
    storeState(state);
    display(state);
    return true;
  }
  async function discard(state) {
    if (!state?.dirty) return true;
    const answer = await window.showWarningMessage('Сохранить изменения обстановки Робота?',
      { modal: true }, 'Сохранить', 'Не сохранять');
    return answer === 'Не сохранять' || (answer === 'Сохранить' && await save(state, false));
  }
  async function open(uri, current, fresh = false) {
    if (current?.job) throw Error('Сначала остановите программу.');
    if (!fresh && !uri) uri = (await window.showOpenDialog({ title: 'Открыть обстановку Робота',
      openLabel: 'Открыть', canSelectMany: false, canSelectFolders: false,
      filters: { 'Обстановка Робота': ['fil'] } }))?.[0];
    if (!fresh && !uri) return;
    if (current && !await discard(current)) return;
    const data = fresh ? { field: emptyField(), name: '', dirty: false, uri: undefined, digest: undefined }
      : await readField(uri);
    const state = current || get(await actions.newKumir());
    if (!current && !await discard(state)) return;
    if (state.actor !== 'robot') await choose('robot', state);
    Object.assign(state, data, { documentId: ++sequence, result: null, touched: true });
    storeState(state);
    clearMark();
    reveal(state);
    return true;
  }
  async function receive(state, message) {
    if (!state || !message || (message.type !== 'ready' && state.documentId !== message.documentId)) return;
    switch (message.type) {
      case 'ready': return display(state);
      case 'stop': if (state.job) actions.stop(); return;
      case 'run':
        if (!state.job) {
          await focus(state);
          if (window.activeTextEditor?.document === state.doc) await commands.executeCommand('xynapseLight.run');
        }
        return;
      case 'line': {
        const editor = window.visibleTextEditors.find(t => t.document === state.doc);
        const line = message.line;
        if (editor && state.result && Number.isInteger(line) && line >= 1 && line <= state.doc.lineCount) {
          const row = state.doc.lineAt(line - 1);
          editor.setDecorations(mark, [row.range]);
          editor.revealRange(row.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
        return;
      }
    }
    if (state.job) return;
    if (message.type === 'reset') { state.result = null; clearMark(); return display(state); }
    if (message.type === 'select' && Object.hasOwn(actors, message.actor)) return choose(message.actor, state);
    if (state.actor !== 'robot') return;
    switch (message.type) {
      case 'open': return open(undefined, state);
      case 'new': return open(undefined, state, true);
      case 'save': case 'saveAs': return save(state, message.type === 'saveAs');
      case 'change':
        state.field = normalizeField(message.field);
        state.result = null;
        state.dirty = state.touched = true;
        if (panel) panel.title = 'Робот •';
        clearTimeout(timer);
        timer = setTimeout(() => storeState(state), 350);
        return;
    }
  }
  async function start(doc, uri) {
    rebind(doc, uri);
    const state = states.get(doc) || get(doc);
    if (state.actor === 'none') return;
    if (state.job) actions.stop();
    clearMark();
    state.result = null;
    const actor = state.actor;
    const program = state.doc;
    const version = program.version;
    const job = await actorJob({ actor, field: state.field }, result => {
      if (state.job !== job) return;
      state.job = null;
      state.result = state.actor === actor && program === state.doc && !program.isClosed &&
        program.version === version ? result : null;
      display(state);
    });
    state.job = job;
    reveal(state);
    return job;
  }
  function active() {
    const doc = window.activeTextEditor?.document;
    return isProgram(doc) ? get(doc) : undefined;
  }
  context.subscriptions.push(mark, workspace.onDidChangeTextDocument(event => {
    const doc = event.document;
    if (!isProgram(doc) || !event.contentChanges.length) return;
    const state = states.get(doc);
    if (state && state.result) { state.result = null; clearMark(); display(state); }
    clearTimeout(lazySync);
    lazySync = setTimeout(() => { if (window.activeTextEditor?.document === doc) sync(doc); }, 140);
  }), workspace.onDidCloseTextDocument(doc => {
    if (doc === bound?.doc) setTimeout(() => {
      if (doc.isClosed && doc === bound?.doc) panel?.dispose();
    }, 250);
  }), { dispose() { clearTimeout(lazySync); clearTimeout(timer); panel?.dispose(); } });
  return {
    sync, rebind, start, choose,
    activeFor(doc) {
      // Clicking Run inside the webview briefly returns focus there while
      // the original compiler is running. Only this document owns that view.
      return !!panel?.active && bound?.doc === doc && window.visibleTextEditors.some(e => e.document === doc);
    },
    fieldFor(doc) {
      const state = states.get(doc);
      if (state?.actor !== 'robot') return;
      // Sharing a snapshot keeps the classroom original intact even when
      // the second editor is used to experiment with an imported field.
      return serializeField(state.field);
    },
    open: uri => open(uri, active()), save: () => save(active(), true),
    show() { const state = active(); return state && state.actor !== 'none' ? reveal(state) : choose(); }
  };
}
module.exports = { createActors, declaration, localField, readField, writeField };
