'use strict';

const vscode = require('vscode');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { renderHome, languages } = require('./home');
const { runFile, stop, showOutput } = require('./runner');
const { diagnostics } = require('./diagnostics');
const { tools, packages } = require('./runtime');
const { createDocuments } = require('./documents');
const { window, workspace, commands, Uri } = vscode;

function safe(action) {
  return async (...args) => {
    try {
      return await action(...args);
    } catch (error) {
      const prefix = ['EACCES', 'EPERM', 'EROFS'].includes(error.code)
        ? 'Нет доступа для записи. Откройте папку, где можно сохранять файлы. ' : '';
      await window.showErrorMessage(prefix + error.message);
    }
  };
}

function activate(context) {
  const docs = createDocuments(vscode, context, true);
  let actors;
  function performers() {
    actors ??= require('./actors').createActors(vscode, context, {
      newKumir: () => docs.newFile('kumir'), stop
    });
    return actors;
  }
  let selected = 'python';
  let busy = false;
  let home;
  let disposed = false;
  let restoreTimer;
  let pendingStart = false;
  const portable = process.env.VSCODE_PORTABLE;
  const local = uri => uri?.scheme === 'file' && !uri.authority;
  // A file outside an open folder is remembered per profile. Portable paths
  // under data/ are stored relative to that folder so a drive letter may change.
  const history = workspace.workspaceFolders?.length ? context.workspaceState : context.globalState;
  function remember(doc) {
    const uri = doc?.uri;
    if (!local(uri) || !/\.(py|[mc]?js|ts|sql|html?|css|cpp|cc|cxx|kum)$/i.test(uri.fsPath)) return;
    const relative = portable && path.relative(portable, uri.fsPath);
    const value = relative && !relative.startsWith('..') && !path.isAbsolute(relative)
      ? { relative } : { absolute: uri.fsPath };
    void history.update('lastFile', value);
  }

  async function create(language) {
    if (!languages.some(([id]) => id === language)) return;
    if (await docs.newFile(language)) home?.dispose();
  }

  async function open() {
    const opened = await docs.open();
    if (opened?.fieldUri) {
      if (await performers().open(opened.fieldUri)) home?.dispose();
    } else if (opened) home?.dispose();
  }

  async function resume() {
    const last = history.get('lastFile', history.get('lastLesson'));
    const file = last?.relative && portable ? path.resolve(portable, last.relative) : last?.absolute;
    if (!file) return open();
    try {
      await fs.access(file);
    } catch {
      return window.showInformationMessage('Файл перемещён или удалён. Нажмите «Открыть файл».');
    }
    const doc = await docs.openDocument(Uri.file(file));
    await window.showTextDocument(doc, { preview: false });
    home?.dispose();
  }

  const onMessage = safe(exclusive(async message => {
    switch (message?.type) {
      case 'new': return create(message.language);
      case 'open': return open();
      case 'openFolder': return commands.executeCommand('workbench.action.files.openFolder');
      case 'resume': return resume();
    }
  }));

  function showHome() {
    pendingStart = false;
    clearTimeout(restoreTimer);
    if (disposed) return;
    if (home) return home.reveal();
    const panel = window.createWebviewPanel('xynapseLight.home', 'Начало', vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [context.extensionUri]
    });
    home = panel;
    panel.webview.onDidReceiveMessage(message => {
      if (message?.type === 'zoom' && Number.isFinite(message.delta)) {
        return commands.executeCommand('xynapseLight.homeWheel', message.delta, message.mode);
      }
      return onMessage(message);
    });
    panel.onDidDispose(() => { if (home === panel) home = undefined; });
    panel.webview.html = renderHome(panel.webview, context.extensionUri, vscode, randomBytes(18).toString('base64'));
  }

  // Only react to a real file tab closing. Focus changes, switching syntax and
  // resolving a Save As can all leave the active editor empty for a moment.
  const hasTabs = () => window.tabGroups.all.some(group => group.tabs.length);
  function restoreStart() {
    clearTimeout(restoreTimer);
    if (!pendingStart || disposed || busy) return;
    restoreTimer = setTimeout(() => {
      if (disposed || busy || !pendingStart) return;
      if (home || hasTabs()) {
        pendingStart = false;
        return;
      }
      if (window.state.focused) showHome();
    }, 120);
  }
  function tabsChanged(event) {
    if (event.opened.length) pendingStart = false;
    if (event.closed.some(({ input }) =>
      (input instanceof vscode.TabInputText && ['file', 'untitled'].includes(input.uri.scheme)) ||
      (input instanceof vscode.TabInputWebview && input.viewType.endsWith('xynapseLight.actor')))) {
      pendingStart = true;
    }
    restoreStart();
  }

  async function chooseLanguage(id) {
    if (typeof id !== 'string') {
      const items = languages.map(([id, label]) => ({ id, label }));
      id = (await window.showQuickPick(items, { placeHolder: 'Выбрать язык' }))?.id;
    }
    if (languages.some(([key]) => key === id)) await docs.selectLanguage(id);
  }

  // Lazy-load the student tools. Starting the editor never spawns a console.
  let sessions;
  let installLibrary;
  function session() {
    if (!sessions) {
      sessions = require('./python_session').createPythonSession(vscode, {
        python: () => tools(vscode.env.appRoot).python,
        env: () => packages(context)
      });
      context.subscriptions.push(sessions);
    }
    return sessions;
  }
  async function run() {
    const source = window.activeTextEditor?.document;
    const kumir = docs.trackOf(source) === 'kumir';
    if (kumir) performers().sync(source);
    const uri = await docs.prepareRun();
    if (!uri) return;
    sessions?.stop();
    let job;
    if (kumir) {
      performers().rebind(source, uri);
      const doc = workspace.textDocuments.find(item => item.uri.toString() === uri.toString());
      const current = () => window.activeTextEditor?.document === doc || performers().activeFor(doc);
      if (!doc || doc.isDirty || !current()) return;
      const native = require('./kumir-native');
      const route = native.route(doc.getText());
      // Keep the interactive preview for the three Light actors. All other
      // actor sets and courses need the original application and its plugins.
      const direct = workspace.getConfiguration('xynapseLight.kumir').get('full', false);
      if (direct || route === 'desktop') return openNative(doc, false);
      const version = doc.version;
      job = await native.check(vscode, doc, checkSaved.native, true, current);
      if (!job) return;
      if (route === 'field') {
        await job.dispose();
        const supported = await native.canPreview(vscode.env.appRoot, doc.getText());
        if (!workspace.isTrusted || doc.isClosed || doc.isDirty || version !== doc.version || !current()) return;
        if (!supported) return openNative(doc, false);
        job = await performers().start(doc, uri);
      }
    }
    try { await runFile(vscode, uri, context, job); }
    catch (error) { job?.dispose(); throw error; }
  }
  async function debug() {
    if (sessions?.active) return sessions.step();
    if (docs.trackOf(window.activeTextEditor?.document) !== 'python') return;
    const uri = await docs.prepareRun();
    if (!uri || !/\.py$/i.test(uri.fsPath)) return;
    stop();
    await session().start('debug', uri);
  }
  async function repl() {
    if (!workspace.isTrusted) throw Error('В ограниченном режиме консоль Python отключена.');
    stop();
    sessions?.stop();
    await session().start('repl', window.activeTextEditor?.document.uri);
  }

  function sync() {
    const doc = window.activeTextEditor?.document;
    const track = docs.trackOf(doc);
    if (track) selected = track;
    if (track === 'kumir') performers().sync(doc);
    else actors?.sync(doc);
    void commands.executeCommand('setContext', 'xynapseLight.track', track || '');
    remember(doc);
  }

  function exclusive(action) {
    return async (...args) => {
      if (busy) return;
      busy = true;
      try {
        await commands.executeCommand('setContext', 'xynapseLight.busy', true);
        await action(...args);
      } finally {
        busy = false;
        sync();
        restoreStart();
        await commands.executeCommand('setContext', 'xynapseLight.busy', false);
      }
    };
  }

  const command = (name, action) => context.subscriptions.push(
    commands.registerCommand('xynapseLight.' + name, safe(action)));
  command('home', showHome);
  command('settings', () => require('./preferences').showSettings(vscode));
  command('selectActor', exclusive(id => performers().choose(id)));
  command('actorPanel', exclusive(() => performers().show()));
  command('openField', exclusive(() => performers().open()));
  command('saveField', exclusive(() => performers().save()));
  async function openNative(doc, teacher) {
    const field = performers().fieldFor(doc);
    return require('./kumir').openExternal(vscode, doc.uri, { teacher, field });
  }
  function original(action) {
    return exclusive(async () => {
      const source = window.activeTextEditor?.document;
      if (docs.trackOf(source) !== 'kumir') return;
      performers().sync(source);
      const uri = await docs.prepareRun();
      performers().rebind(source, uri);
      const doc = window.activeTextEditor?.document;
      if (uri && doc && !doc.isDirty && doc.uri.toString() === uri.toString() && /\.kum$/i.test(uri.fsPath)) {
        return action(doc);
      }
    });
  }
  command('kumirExternal', original(doc => openNative(doc, false)));
  command('kumirTeacher', original(doc => openNative(doc, true)));
  command('kumirCheck', original(doc => require('./kumir-native').check(vscode, doc, checkSaved.native)));
  let shell;
  command('terminal', () => {
    shell ??= require('./terminal').createShell(vscode, context, docs);
    return shell();
  });
  command('run', exclusive(run));
  command('stop', () => sessions?.active ? sessions.stop() : stop());
  command('output', () => sessions?.active ? sessions.showOutput() : showOutput());
  command('step', exclusive(debug));
  command('variables', () => sessions?.variables());
  command('resumeProgram', () => sessions?.resume());
  command('repl', exclusive(repl));
  command('restartRepl', () => sessions?.restart());
  command('importModule', exclusive(async () => {
    if (!['javascript', 'typescript', 'cpp'].includes(docs.trackOf(window.activeTextEditor?.document))) return;
    const uri = await docs.prepareRun();
    if (uri) await require('./local_module').importModule(vscode, uri);
  }));
  command('packages', () => {
    installLibrary ??= require('./packages').createInstaller(vscode, context);
    return installLibrary();
  });
  command('new', exclusive(() => create(selected)));
  command('open', exclusive(open));
  const checkSaved = diagnostics(context);
  const save = async action => {
    const source = window.activeTextEditor?.document;
    const uri = await action();
    actors?.rebind(source, uri);
    checkSaved(uri);
  };
  command('save', exclusive(() => save(docs.save)));
  command('saveAs', exclusive(() => save(docs.saveAs)));
  command('language', exclusive(chooseLanguage));
  const status = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  status.text = '$(home) Начало';
  status.tooltip = 'Создать или открыть файл (Ctrl+Alt+H)';
  status.command = 'xynapseLight.home';
  status.show();
  const prompt = window.createStatusBarItem('shell', vscode.StatusBarAlignment.Left, 999);
  prompt.name = 'Терминал';
  prompt.text = '$(terminal) Терминал';
  prompt.tooltip = 'Открыть терминал (Ctrl+Ё)';
  prompt.command = 'xynapseLight.terminal';
  prompt.show();
  context.subscriptions.push(prompt);
  context.subscriptions.push(status, window.onDidChangeActiveTextEditor(sync),
    workspace.onDidOpenTextDocument(sync), workspace.onDidSaveTextDocument(remember),
    window.tabGroups.onDidChangeTabs(tabsChanged),
    window.tabGroups.onDidChangeTabGroups(restoreStart),
    window.onDidChangeWindowState(state => { if (state.focused) restoreStart(); }),
    { dispose: () => {
      disposed = true;
      clearTimeout(restoreTimer);
      home?.dispose();
      stop();
    } });
  require('./decorations').activate(vscode, context);
  sync();
  if (!hasTabs()) showHome();
}

module.exports = { activate };
