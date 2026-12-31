'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const tracks = new Map([
  ['kumir', ['kum']],
  ['python', ['py']],
  ['javascript', ['js', 'mjs', 'cjs']],
  ['typescript', ['ts']],
  ['cpp', ['cpp', 'cc', 'cxx']],
  ['sql', ['sql']],
  ['html', ['html', 'htm']],
]);
const extensions = new Map();
for (const [id, suffixes] of tracks) {
  for (const suffix of suffixes) extensions.set(suffix, id);
}

function languageOf(file) {
  return extensions.get(path.extname(file).slice(1).toLowerCase());
}

function trackOf(doc) {
  if (!doc || !['file', 'untitled'].includes(doc.uri.scheme)) return;
  const file = doc.uri.fsPath;
  if (path.extname(file)) return languageOf(file);
  if (doc.uri.scheme === 'untitled' && tracks.has(doc.languageId)) return doc.languageId;
}

function local(uri) {
  return uri?.scheme === 'file' && !uri.authority && path.isAbsolute(uri.fsPath);
}

function key(file) {
  const full = path.normalize(file);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

function createDocuments(vscode, context, includeFields = false) {
  const { workspace, window, Uri, commands } = vscode;
  const active = () => window.activeTextEditor?.document;
  const recent = new Set();
  const drafts = new WeakMap();

  function remember(doc) {
    if (!trackOf(doc) || doc.isClosed) return;
    recent.delete(doc);
    recent.add(doc);
  }
  remember(active());
  context.subscriptions.push(
    window.onDidChangeActiveTextEditor(editor => remember(editor?.document)),
    workspace.onDidCloseTextDocument(doc => recent.delete(doc))
  );

  // A file can stay in textDocuments after its tab closes. Restored tabs,
  // conversely, may not have been active since the extension started.
  const tabKey = uri => uri.scheme + ':' + key(uri.fsPath);
  function openTabs() {
    const tabs = new Map();
    for (const group of window.tabGroups.all) {
      for (const { input } of group.tabs) {
        if (input instanceof vscode.TabInputText) {
          tabs.set(tabKey(input.uri), { uri: input.uri, viewColumn: group.viewColumn });
        }
      }
    }
    return tabs;
  }

  async function show(doc, viewColumn) {
    await window.showTextDocument(doc, { preview: false, viewColumn });
    remember(doc);
    return doc;
  }

  // A path-bound untitled editor is dirty even before the first keystroke.
  // Keep a single clean scratch tab until there is something to save.
  async function makeDraft(id = 'python', tabs = openTabs()) {
    if (!tracks.has(id)) throw new Error('Выберите язык программы.');
    let doc = workspace.textDocuments.find(item =>
      // The Windows host sometimes reports a pristine, empty untitled model
      // as dirty until the first edit. Only reuse a draft we created ourselves.
      drafts.has(item) && !item.isClosed && tabs.has(tabKey(item.uri)) &&
      (!item.isDirty || item.version === drafts.get(item)) && !item.getText()
    );
    if (!doc) {
      doc = await workspace.openTextDocument({ language: id });
    } else if (doc.languageId !== id) {
      doc = await vscode.languages.setTextDocumentLanguage(doc, id);
    }
    drafts.set(doc, doc.version);
    return show(doc, tabs.get(tabKey(doc.uri))?.viewColumn);
  }

  async function selectLanguage(id) {
    if (!tracks.has(id)) throw new Error('Выберите язык программы.');
    const source = active();
    if (trackOf(source) === id) return source;
    remember(source);
    const tabs = openTabs();
    const matches = doc => !doc.isClosed && trackOf(doc) === id && tabs.has(tabKey(doc.uri));
    const previous = [...recent].findLast(matches) || workspace.textDocuments.find(matches);
    if (previous) return show(previous, tabs.get(tabKey(previous.uri)).viewColumn);
    // VS Code loads restored, inactive file tabs lazily.
    for (const { uri, viewColumn } of tabs.values()) {
      if (local(uri) && languageOf(uri.fsPath) === id) {
        // A tab restored from a USB drive can outlive the drive.
        if (!await fs.stat(uri.fsPath).then(stat => stat.isFile(), () => false)) continue;
        const doc = await openDocument(uri);
        if (active() !== source || !openTabs().has(tabKey(uri))) return;
        return show(doc, viewColumn);
      }
    }
    if (active() !== source) return;
    return makeDraft(id, tabs);
  }

  async function openDocument(uri) {
    if (!/\.kum$/i.test(uri.fsPath) || workspace.textDocuments.some(doc =>
      !doc.isClosed && doc.uri.toString() === uri.toString())) return workspace.openTextDocument(uri);
    let handle;
    let encoding;
    try {
      const stat = await fs.stat(uri.fsPath);
      if (stat.isFile()) {
        handle = await fs.open(uri.fsPath, 'r');
        const buffer = Buffer.alloc(4096);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const head = buffer.subarray(0, bytesRead);
        const detected = require('./kumir-native').encoding(head);
        if (detected === 'UTF-16LE') encoding = 'utf16le';
        if (detected === 'UTF-16BE') encoding = 'utf16be';
      }
    } finally { await handle?.close(); }
    return workspace.openTextDocument(uri, encoding ? { encoding } : undefined);
  }

  async function open() {
    const picked = await window.showOpenDialog({
      canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
      openLabel: 'Открыть файл',
      filters: { 'Программы': [...extensions.keys(), ...(includeFields ? ['fil'] : [])], 'Все файлы': ['*'] },
    });
    if (!picked?.length) return;
    if (!local(picked[0])) throw new Error('Выберите файл на этом компьютере.');
    if (includeFields && /\.fil$/i.test(picked[0].fsPath)) return { fieldUri: picked[0] };
    return show(await openDocument(picked[0]));
  }

  function roots() {
    if (!workspace.isTrusted || vscode.env.remoteName) return [];
    const folders = (workspace.workspaceFolders || []).map(folder => folder.uri).filter(local);
    const portable = process.env.VSCODE_PORTABLE;
    const defaults = [];
    if (portable && path.isAbsolute(portable)) defaults.push(path.join(portable, 'Projects'));
    defaults.push(path.join(os.homedir(), 'Documents', 'Xynapse Light'));
    return [
      ...folders.map(folder => ({ root: folder.fsPath, create: false })),
      ...defaults.filter(root => local(Uri.file(root))).map(root => ({ root, create: true })),
    ];
  }

  // Use the same folder as the first Save, without creating a draft or file.
  async function terminalFolder() {
    const uri = active()?.uri;
    const locations = roots();
    if (local(uri)) locations.unshift({ root: path.dirname(uri.fsPath), create: false });
    for (const { root, create } of locations) {
      try {
        if (create) await fs.mkdir(root, { recursive: true });
        if ((await fs.stat(root)).isDirectory()) return root;
      } catch {
        // A removable drive or a previous document folder may be gone.
      }
    }
    return os.homedir();
  }

  async function writeDraft(text, id, valid) {
    const stem = id === 'sql' ? 'query' : id === 'html' ? 'index' : 'main';
    const ext = '.' + tracks.get(id)[0];
    const used = new Set(workspace.textDocuments.filter(item =>
      !item.isClosed && ['file', 'untitled'].includes(item.uri.scheme)
    ).map(item => key(item.uri.fsPath)));
    for (const { uri } of openTabs().values()) {
      if (local(uri) || uri.scheme === 'untitled') used.add(key(uri.fsPath));
    }
    for (const { root, create } of roots()) {
      if (!valid()) return;
      try {
        if (create) await fs.mkdir(root, { recursive: true });
        for (let n = 1; n <= 1000; n++) {
          const file = path.join(root, stem + (n === 1 ? '' : '-' + n) + ext);
          if (used.has(key(file))) continue;
          if (!valid()) return;
          try {
            // Reserve and write in one exclusive operation. Another IDE window
            // may have created this name while the pupil was typing.
            // KuMir 2 assumes UTF-16 when a .kum file has no encoding marker.
            const bytes = id === 'kumir' ? '\uFEFF' + text : text;
            await fs.writeFile(file, bytes, { flag: 'wx', encoding: 'utf8' });
            return Uri.file(file);
          } catch (error) {
            if (!['EEXIST', 'EISDIR'].includes(error.code)) throw error;
          }
        }
      } catch (error) {
        if (!['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR', 'EEXIST', 'ENAMETOOLONG'].includes(error.code)) {
          throw error;
        }
      }
    }
  }

  async function saveDraft(doc, id) {
    const version = doc.version;
    const text = doc.getText();
    const valid = () => workspace.isTrusted && active() === doc && !doc.isClosed && doc.version === version;
    let target;
    try {
      target = await writeDraft(text, id, valid);
    } catch (error) {
      if (error.code === 'ENOSPC') throw new Error('На диске закончилось место. Сохраните программу на другой диск.');
      throw error;
    }
    const warn = () => {
      const copy = target ? ' Копия записана в ' + target.fsPath + '.' : '';
      void window.showWarningMessage('Черновик изменился или не удалось заменить вкладку. Проверьте текст и сохраните ещё раз.' + copy);
    };
    if (!valid() || doc.getText() !== text) return warn();
    if (!target) return workspace.saveAs(doc.uri);

    // The workbench compares the file and live buffer before replacing the
    // untitled editor. Never close or clear a dirty editor from the extension.
    try {
      const result = await commands.executeCommand('xynapseLight.saveDraft', doc.uri, target);
      if (!local(result) || key(result.fsPath) !== key(target.fsPath)) return warn();
      return result;
    } catch {
      return warn();
    }
  }

  async function save(doc, as, running) {
    if (!doc || doc.isClosed) throw new Error('Сначала откройте файл или создайте программу.');
    const uri = doc.uri;
    if (!local(uri) && uri.scheme !== 'untitled') throw new Error('Выберите локальный файл программы.');
    if (running && !workspace.isTrusted) throw new Error('В ограниченном режиме запуск отключён.');
    const id = trackOf(doc);
    if (running && !id) throw new Error('Откройте программу Python, JavaScript, TypeScript, C++, SQL, HTML или КуМир.');

    // Use the canonical URI returned by the native save operation. Focus can
    // move to a completely unrelated editor while a dialog is open.
    let result = uri;
    if (as) {
      result = await workspace.saveAs(uri);
    } else if (uri.scheme === 'untitled') {
      if (id && drafts.has(doc) && workspace.isTrusted && !vscode.env.remoteName) {
        result = await saveDraft(doc, id);
      } else {
        result = await workspace.saveAs(uri);
      }
    } else if (doc.isDirty) {
      result = await workspace.save(uri);
    }

    if (!result) return;
    if (!local(result)) throw new Error('Сохраните программу на этом компьютере.');
    const saved = workspace.textDocuments.find(current =>
      local(current.uri) && key(current.uri.fsPath) === key(result.fsPath)
    );
    if (saved) remember(saved);
    if (running) {
      if (!workspace.isTrusted || saved?.isDirty) return;
      if (uri.scheme === 'file' && (doc.isClosed || active() !== doc)) return;
      if (languageOf(result.fsPath) !== id) {
        throw new Error('Сохраните программу с расширением выбранного языка (' + tracks.get(id).map(ext => '.' + ext).join(', ') + ').');
      }
    }
    return result;
  }

  async function prepareRun() {
    if (!workspace.isTrusted) {
      const manage = 'Управление доверием';
      const choice = await window.showWarningMessage('Запуск отключён в ограниченном режиме.',
        { modal: true, detail: 'Можно продолжить редактирование или проверить настройки доверия.' }, manage);
      if (choice === manage) await commands.executeCommand('workbench.trust.manage');
      return;
    }
    return save(active(), false, true);
  }

  // Serialize quick repeated key presses, including the native save dialogs.
  let pending = Promise.resolve();
  function serial(action) {
    return (...args) => {
      const next = pending.then(() => action(...args));
      pending = next.catch(() => {});
      return next.catch(error => {
        if (error?.name === 'Canceled' || error?.name === 'CancellationError') return;
        throw error;
      });
    };
  }

  return {
    terminalFolder, openDocument,
    newFile: serial(makeDraft),
    selectLanguage: serial(selectLanguage),
    open: serial(open),
    save: serial(() => save(active(), false, false)),
    saveAs: serial(() => save(active(), true, false)),
    prepareRun: serial(prepareRun),
    trackOf,
  };
}

module.exports = { createDocuments, suffixes: [...extensions.keys()] };
