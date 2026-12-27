'use strict';

const vscode = require('vscode');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { renderHome } = require('./home');
const lessons = require('./lessons');
const { runFile, stop } = require('./runner');
const { diagnostics } = require('./diagnostics');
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

async function newFile(folder, lesson) {
  const { name, ext } = path.parse(lesson.filename);
  for (let index = 1; index <= 1000; index++) {
    const file = path.join(folder, name + (index === 1 ? '' : '-' + index) + ext);
    try {
      await fs.writeFile(file, lesson.source, { encoding: 'utf8', flag: 'wx' });
      return Uri.file(file);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('В этой папке уже много копий урока. Выберите другую папку.');
}

async function reveal(uri) {
  const doc = await workspace.openTextDocument(uri);
  await window.showTextDocument(doc, { preview: false });
}

function activate(context) {
  let home;
  let lessonFolder;
  let opening = false;
  const portable = process.env.VSCODE_PORTABLE;
  const local = uri => uri?.scheme === 'file' && !uri.authority;
  // A file outside an open folder is remembered per profile. Portable paths
  // under data/ are stored relative to that folder so a drive letter may change.
  const history = workspace.workspaceFolders?.length ? context.workspaceState : context.globalState;
  function remember(editor) {
    const uri = editor?.document.uri;
    if (!local(uri) || !/\.(py|[mc]?js|ts|sql|html?|css|cpp|cc|cxx)$/i.test(uri.fsPath)) return;
    const relative = portable && path.relative(portable, uri.fsPath);
    const value = relative && !relative.startsWith('..') && !path.isAbsolute(relative)
      ? { relative } : { absolute: uri.fsPath };
    void history.update('lastLesson', value);
  }

  async function folder() {
    const folders = workspace.workspaceFolders;
    if (folders?.length) {
      const item = folders.length === 1 ? folders[0] : await window.showWorkspaceFolderPick();
      if (!item) return;
      if (!local(item.uri)) throw new Error('Выберите локальную папку для уроков.');
      return item.uri.fsPath;
    }
    if (!lessonFolder) {
      const suggested = portable ? path.join(portable, 'Projects')
        : path.join(os.homedir(), 'Documents', 'Xynapse Light');
      const choose = 'Выбрать папку…';
      const create = 'Создать';
      const answer = await window.showInformationMessage('Где сохранить урок?', {
        modal: true, detail: 'Можно создать рабочую папку по адресу ' + suggested +
          ' или выбрать свою. Ваши предыдущие решения сохранятся.'
      }, create, choose);
      if (answer === create) lessonFolder = suggested;
      if (answer === choose) {
        const picked = await window.showOpenDialog({
          canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
          openLabel: 'Сохранить здесь'
        });
        if (local(picked?.[0])) lessonFolder = picked[0].fsPath;
      }
    }
    if (lessonFolder) await fs.mkdir(lessonFolder, { recursive: true });
    return lessonFolder;
  }

  async function openLesson(id) {
    if (opening) return;
    const lesson = lessons.find(entry => entry.id === id);
    if (!lesson) return;
    opening = true;
    try {
      if (!workspace.isTrusted) {
        const doc = await workspace.openTextDocument({ language: lesson.language, content: lesson.source });
        await window.showTextDocument(doc, { preview: false });
        return;
      }
      const root = await folder();
      if (root) await reveal(await newFile(root, lesson));
    } catch (error) {
      lessonFolder = undefined;
      throw error;
    } finally {
      opening = false;
    }
  }

  const help = async () => {
    const file = path.resolve(vscode.env.appRoot, '..', '..', 'Guide.html');
    await fs.access(file);
    if (!await vscode.env.openExternal(Uri.file(file))) {
      throw new Error('Откройте Guide.html из папки Xynapse Light в браузере.');
    }
  };

  const onMessage = safe(async message => {
    switch (message?.type) {
      case 'lesson': return openLesson(message.id);
      case 'open': return commands.executeCommand('workbench.action.files.openFile');
      case 'openFolder': return commands.executeCommand('workbench.action.files.openFolder');
      case 'help': return help();
      case 'resume': {
        const last = history.get('lastLesson');
        const file = last?.relative && portable ? path.resolve(portable, last.relative) : last?.absolute;
        if (!file) return window.showInformationMessage('Откройте первый урок или свой файл.');
        try {
          await fs.access(file);
        } catch {
          return window.showInformationMessage('Файл перемещён или удалён. Нажмите «Открыть файл».');
        }
        return reveal(Uri.file(file));
      }
    }
  });

  function showHome() {
    if (home) return home.reveal();
    const panel = window.createWebviewPanel('xynapseLight.home', 'Уроки', vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [context.extensionUri]
    });
    home = panel;
    panel.webview.onDidReceiveMessage(onMessage);
    panel.onDidDispose(() => { home = undefined; });
    panel.webview.html = renderHome(panel.webview, context.extensionUri, vscode, randomBytes(18).toString('base64'));
  }

  async function run(uri) {
    const doc = window.activeTextEditor?.document;
    if (!workspace.isTrusted) {
      return window.showWarningMessage('Запуск отключён в ограниченном режиме. Откройте доверенную папку.');
    }
    if (doc && (!uri || uri.toString() === doc.uri.toString())) {
      if ((doc.isDirty || doc.isUntitled) && !await doc.save()) return;
      uri = doc.isUntitled ? window.activeTextEditor?.document.uri : doc.uri;
    }
    await runFile(vscode, uri, context);
  }

  const command = (name, action) => context.subscriptions.push(
    commands.registerCommand('xynapseLight.' + name, safe(action)));
  command('home', showHome);
  command('help', help);
  command('lesson', async () => {
    const item = await window.showQuickPick(lessons.map(lesson => ({
      label: lesson.title, description: lesson.filename, detail: lesson.description, id: lesson.id
    })), { placeHolder: 'Выберите пример', matchOnDescription: true });
    if (item) await openLesson(item.id);
  });
  command('run', run);
  command('stop', stop);
  const status = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  status.text = '$(book) Уроки';
  status.tooltip = 'Открыть уроки  (Ctrl+Alt+H)';
  status.command = 'xynapseLight.home';
  status.show();
  context.subscriptions.push(status, window.onDidChangeActiveTextEditor(remember), {
    dispose: () => { home?.dispose(); stop(); }
  });
  diagnostics(context);
  remember(window.activeTextEditor);
  if (!window.tabGroups.all.some(group => group.tabs.length) &&
      workspace.getConfiguration('xynapseLight').get('showLessons', true)) showHome();
}

module.exports = { activate };
