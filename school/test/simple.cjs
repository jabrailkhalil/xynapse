// Runs in Node against the disposable editor window created by simple.ps1.
// Playwright connects to the desktop app. No browser, clipboard or user folder is needed.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, basename } = require('node:path');
const [pw, root, endpoint, version, graphics, mode] = process.argv.slice(2);
const { chromium } = require(pw);
const portable = fs.existsSync(join(root, 'data'));
const profile = portable ? join(root, 'data', 'user-data') : join(root, 'profile');
const projects = portable ? join(root, 'data', 'Projects') : join(root, 'home', 'Documents', 'Xynapse Light');
const distribution = fs.existsSync(join(root, 'XynapseLight.exe')) ? 'portable zip' : portable ? 'portable profile' : 'desktop';
const report = { version, graphics, mode, distribution, passed: [], screenshots: [], layouts: [], errors: [] };
const start = Date.now();
let page;
const activeTab = () => page.locator('.part.editor .tab.active:visible').first();
const actions = {
  new: 'Создать файл', open: 'Открыть файл', save: 'Сохранить файл',
  run: 'Запустить программу', stop: 'Остановить программу', language: 'Выбрать язык',
};
const languages = {
  python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript',
  cpp: 'C++', sql: 'SQL', html: 'HTML + CSS', kumir: 'КуМир',
};
const control = id => id === 'language' ? page.locator('.part.editor .editor-actions select.monaco-select-box:visible').first() :
  page.locator('.part.editor .editor-actions .action-label:visible')
  .and(page.locator('[aria-label*="' + actions[id] + '"]')).first();
const languageButton = (frame, id) => frame.locator(
  'button[data-language="' + id + '"], button[data-lang="' + id + '"]'
);
const editor = () => page.locator('.part.editor .monaco-editor:visible').first();
const terminal = () => page.locator('.xterm:visible').last();
const picker = () => page.locator('.quick-input-widget:visible input:visible').first();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function pass(message) {
  console.log('OK', message);
  report.passed.push(message);
}
async function waitFor(fn, name, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(120);
  }
  throw Error('Timed out waiting for ' + name);
}
async function capture(name) {
  let file = name + '.png';
  let data = await page.screenshot({ scale: 'css', timeout: 5000 });
  for (const quality of [82, 55, 35]) {
    if (data.length < 1_000_000) break;
    file = name + '.jpg';
    data = await page.screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 5000 });
  }
  assert.ok(data.length < 1_000_000, 'Screenshot exceeds the size limit');
  fs.writeFileSync(join(root, file), data);
  report.screenshots.push(file);
}
function updateSettings(values) {
  const file = join(profile, 'User', 'settings.json');
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...current, ...values }, null, 2));
}
function checkExtensions() {
  const cache = join(profile, 'CachedProfilesData', '__default__profile__');
  const read = type => JSON.parse(fs.readFileSync(join(cache, 'extensions.' + type + '.cache'), 'utf8')).result;
  assert.equal(read('user').length, 0);
  const builtins = read('builtin');
  if (mode === 'zoom') {
    const manifest = id => builtins.find(x => x.identifier.id === 'vscode.' + id).manifest;
    assert.equal(manifest('python').displayName, 'Основы языка Python');
    assert.match(manifest('html-language-features').displayName, /Возможности языка/);
    assert.ok(!builtins.some(x => ['vscode.git', 'vscode.github', 'vscode.ipynb', 'vscode.microsoft-authentication'].includes(x.identifier.id)));
    const restart = manifest('typescript-language-features').contributes.commands.find(x => x.command === 'typescript.restartTsServer');
    assert.equal(restart.title.value, 'Перезапустить сервер TS');
    pass('Built-in Python, HTML and TypeScript labels resolve in Russian');
  }
  const school = builtins.find(x => x.identifier.id === 'xynapse.school');
  assert.ok(school?.isValid && school.isBuiltin);
  const contributions = school.manifest.contributes;
  assert.deepEqual(contributions.snippets.map(s => s.language).sort(), ['cpp', 'css', 'html', 'kumir', 'python', 'sql']);
  assert.ok(contributions.grammars.some(g => g.scopeName === 'source.kumir'));
  assert.ok(!contributions.commands.some(c => /\.(lesson|insert|toggleHelpers)$/i.test(c.command)));
  for (const ext of builtins) {
    assert.doesNotMatch(ext.identifier.id, /xynapse-assistant|\.continue$|\.bvc$/i);
    for (const cmd of ext.manifest.contributes?.commands || []) {
      assert.doesNotMatch(cmd.command, /bvc|^xynapse\./i);
    }
  }
  pass('Built-in school tools load without user extensions, Assistant or BVC');
}
function checkLogs() {
  const base = join(profile, 'logs');
  const files = fs.readdirSync(base, { recursive: true });
  for (const name of ['main.log', 'renderer.log', 'exthost.log']) {
    const matches = files.filter(p => basename(p) === name);
    assert.ok(matches.length, 'Missing ' + name);
    const data = matches.map(p => fs.readFileSync(join(base, p), 'utf8')).join('\n');
    if (name === 'exthost.log') assert.match(data, /_doActivateExtension xynapse\.school,/i);
    const problems = data.split(/\r?\n/).filter(line =>
      /\[(error|critical)\]|uncaught exception|unresponsive|Blocked vscode-file request/i.test(line));
    for (const line of problems.slice(0, 3)) report.errors.push(name + ' ' + line.slice(0, 300));
  }
  assert.deepEqual(report.errors, []);
  pass('No uncaught exceptions or errors in main, renderer and extension host logs');
}

async function code() {
  const rows = await editor().locator('.view-lines .view-line').allTextContents();
  return rows.join('\n').replace(/\u00a0/g, ' ').trimEnd();
}
async function expectCode(pattern, reason) {
  await waitFor(async () => pattern.test(await code()), reason, 4500);
}
async function checkSavedTabs(files) {
  // Tabs outside the horizontal scroll area still belong to the editor group.
  const tabs = page.locator('.part.editor .tab');
  await waitFor(async () => {
    const state = await tabs.evaluateAll(items => items.map(item => ({
      name: item.querySelector('.label-name')?.textContent || item.innerText,
      dirty: item.classList.contains('dirty'),
    })));
    return state.length === files.length && !state.some(t => t.dirty) &&
      files.every(file => state.some(t => t.name.trim() === basename(file)));
  }, 'exactly ' + files.length + ' clean saved tabs without leftover drafts', 4500);
  pass('Exactly ' + files.length + ' saved file tab(s) remain, with no dirty duplicates');
}
async function focusCode() {
  await editor().locator('.view-lines').click();
}
async function output() {
  const lines = await terminal().locator('.xterm-rows > div, .xterm-accessibility-tree > div').allTextContents();
  return lines.join('\n').replace(/\u00a0/g, ' ');
}
async function expectOutput(text, ms) {
  await waitFor(async () => (await output()).includes(text), 'terminal output ' + text, ms);
}
async function connect() {
  const browser = await chromium.connectOverCDP(endpoint);
  for (const c of browser.contexts()) await c.setOffline(true);
  page = await waitFor(() => browser.contexts().flatMap(c => c.pages())
    .find(p => p.url().includes('workbench.html')), 'Light workbench', 40000);
  page.setDefaultTimeout(15000);
  page.on('pageerror', err => report.errors.push(err.message.slice(0, 240)));
  await page.locator('.monaco-workbench').waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  return browser;
}

async function startFrame() {
  await activeTab().filter({ hasText: 'Начало' }).waitFor({ timeout: 35000 });
  return waitFor(async () => {
    for (const frame of page.frames()) {
      if (frame.url().startsWith('vscode-webview:') &&
          await languageButton(frame, 'python').isVisible().catch(() => false)) {
        await frame.waitForLoadState('load');
        return frame;
      }
    }
  }, 'the start page');
}
async function homeLayout(frame, name, width, height) {
  await page.setViewportSize({ width, height });
  await delay(350);
  // On high-DPI Windows, CDP can resize the workbench before the embedded
  // page gets its new scale. Wait for matching CSS pixels before hit testing.
  const aligned = async () => {
    const box = await page.locator('.part.editor:visible').first().boundingBox();
    return box && Math.abs(box.width - await frame.evaluate(() => innerWidth)) < 4;
  };
  if (!await aligned()) {
    await page.setViewportSize({ width: width - 1, height });
    await delay(150);
    await page.setViewportSize({ width, height });
    await waitFor(aligned, 'Start page to match the editor width', 5500);
  }
  const info = await frame.evaluate(() => {
    const buttons = [...document.querySelectorAll('button[data-language], button[data-lang], button[data-action]')];
    const visible = buttons.filter(el => el.getClientRects().length);
    const clipped = visible.filter(el => {
      const r = el.getBoundingClientRect();
      return r.left < -1 || r.right > innerWidth + 1;
    });
    return {
      theme: document.body.className, width: innerWidth, height: innerHeight,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      clipped: clipped.map(el => el.innerText),
    };
  });
  report.layouts.push({ name, ...info });
  await capture(name);
  assert.ok(info.width > 0 && info.height > 0 && info.overflow <= 1);
  assert.deepEqual(info.clipped, []);
  pass('Start page fits ' + width + '×' + height + ' (' + name + ')');
}
async function startPage() {
  const frame = await startFrame();
  report.startPageMs = Date.now() - Number(process.argv[9]);
  checkExtensions();
  assert.equal(await page.locator('.part.editor .tab').count(), 1);
  assert.equal(await page.locator('.xl-side, .xl-top, [data-xl-insert]').count(), 0);
  assert.equal(await frame.locator('[data-lesson], .lesson').count(), 0);
  assert.doesNotMatch(await frame.locator('body').innerText(), /урок|задани|Xynapse Assistant|\bBVC\b/i);
  await page.setViewportSize({ width: 1366, height: 800 });
  await frame.locator('svg.orbit').waitFor();
  for (const id of Object.keys(languages)) await languageButton(frame, id).waitFor();
  for (const id of ['open', 'openFolder', 'resume']) await frame.locator('[data-action="' + id + '"]').waitFor();
  const views = page.locator('.part.activitybar .composite-bar .action-item:visible');
  await views.nth(0).locator('.codicon-explorer-view-icon').waitFor();
  await views.nth(1).locator('.codicon-search-view-icon').waitFor();
  assert.equal(await views.count(), 2);
  pass('Offline start shows the rocket, seven languages, Explorer and Search, without lessons or inserts');
  await homeLayout(frame, 'first-launch', 1366, 800);
  if (mode === 'full') {
    await homeLayout(frame, 'compact-dark', 900, 600);
    updateSettings({ 'files.simpleDialog.enable': true, 'workbench.colorTheme': 'Default Light Modern' });
    await frame.locator('body.vscode-light').waitFor();
    await homeLayout(frame, 'compact-light', 900, 600);
    await homeLayout(frame, 'light', 1366, 800);
    updateSettings({ 'workbench.colorTheme': undefined });
    await frame.locator('body.vscode-dark').waitFor();
  }
  const py = languageButton(frame, 'python');
  await py.hover();
  await waitFor(() => py.evaluate(el => el.matches(':hover')), 'pointer over Python on Start', 3500);
  await py.click();
  await expectLanguage('python');
  await expectCode(/^$/, 'empty Python draft');
  await page.locator('.part.editor .tab').filter({ hasText: 'Начало' }).waitFor({ state: 'detached' });
  assert.equal(await page.locator('.part.editor .tab').count(), 1);
  await capture('blank-python');
  pass('The first Python click closes Start and opens one empty editor');
}
async function editorLayout(name, width, height) {
  await page.setViewportSize({ width, height });
  await delay(350);
  const bounds = await editor().boundingBox();
  assert.ok(bounds && bounds.width >= 300 && bounds.height > 140);
  report.layouts.push({ name, width, height, editor: bounds });
  await capture(name);
}
async function hover(id, screenshot) {
  const button = control(id);
  await button.hover({ timeout: 4500 });
  assert.ok(await button.evaluate(el => el.matches(':hover') && el.getBoundingClientRect().width > 0));
  if (screenshot) {
    await page.locator('.monaco-hover:visible').filter({ hasText: actions[id] }).first().waitFor({ timeout: 3500 });
    await capture(screenshot);
  }
}
async function expectLanguage(id) {
  await editor().locator('.view-lines').waitFor({ timeout: 4800 });
  await control('language').waitFor({ timeout: 4800 });
  const expected = id === 'html' ? 'HTML' : languages[id];
  await waitFor(async () => {
    const label = await control('language').evaluate(el => el.selectedOptions[0]?.textContent);
    const status = await page.locator('[id="status.editor.mode"]').allTextContents();
    return label === languages[id] && (status.some(s => s?.includes(expected)) ||
      (await editor().getAttribute('data-mode-id')) === id);
  }, 'active language ' + id, 4500);
}
async function language(id, fresh = true) {
  await expectToolbarReady();
  await control('language').click();
  const rows = page.locator('.monaco-select-box-dropdown-container:visible .monaco-list-row:visible');
  const choice = rows.filter({ hasText: languages[id] }).first();
  await choice.waitFor({ timeout: 3000 });
  await waitFor(async () => await rows.count() === Object.keys(languages).length && choice.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + 5, r.y + r.height / 2));
  }, undefined, { timeout: 1500 }).catch(() => false), 'all selectable rows in the language menu', 2400);
  await delay(220);
  if (id === 'javascript' && fresh) await capture('languages');
  await choice.click({ timeout: 3000 });
  await rows.first().waitFor({ state: 'hidden', timeout: 3000 });
  await expectLanguage(id);
  if (fresh) await expectCode(/^$/, 'a new empty file for ' + id);
}
async function expectToolbarReady() {
  await control('run').waitFor({ timeout: 3500 });
  await waitFor(async () => (await control('run').getAttribute('aria-disabled')) !== 'true',
    'the file action to finish', 3000);
}
const runArrow = () => page.locator('.part.editor .editor-actions [aria-label="Параметры запуска"]:visible').first();
async function openRunMenu(name) {
  await expectToolbarReady();
  await runArrow().click({ timeout: 4200 });
  const menu = page.locator('.monaco-menu:visible').filter({ hasText: 'Запустить' }).first();
  await menu.waitFor({ timeout: 3200 });
  await delay(350);
  const item = title => menu.locator('.action-item').filter({ hasText: title }).first();
  assert.ok(await item('Запустить').isVisible());
  assert.equal(await item('Показать результат').isVisible(), name !== 'menu-before-run');
  assert.equal(await item('Остановить программу').isVisible(), name !== 'menu-before-run');
  await capture(name);
  return item;
}

async function runMenu() {
  await typeProgram('print("Проверка меню")');
  const before = await openRunMenu('menu-before-run');
  for (const label of ['Запустить по шагам', 'Консоль Python', 'Установить библиотеку', 'Открыть терминал']) {
    assert.ok(await before(label).isVisible());
  }
  await before('Запустить').click({ timeout: 3000 });
  await expectOutput('Проверка меню', 6500);
  await expectOutput('Программа выполнена.');
  await terminal().click();
  await page.keyboard.press('Control+j');
  await terminal().waitFor({ state: 'hidden', timeout: 3200 });
  const finished = await openRunMenu('menu-with-result');
  await finished('Показать результат').click({ timeout: 3200 });
  await terminal().waitFor({ timeout: 4000 });
  await expectOutput('Проверка меню', 3000);
  const shown = await openRunMenu('menu-stop');
  await shown('Остановить программу').click({ timeout: 3200 });
  await terminal().waitFor({ state: 'hidden', timeout: 3500 });
  await control('run').waitFor();
  await typeProgram('print("Повторный запуск")');
  await finishRun('primary-run', 'Повторный запуск');
  pass('Run menu launches, reveals the hidden result, stops, and keeps Run as the main action');
}
async function typeProgram(source) {
  await focusCode();
  await page.keyboard.press('Control+a');
  if (/^(алг |использовать )/.test(source)) {
    // Playwright types newlines as key presses. Replace each automatic indent
    // with the explicit spaces in this fixture, without using the clipboard.
    let first = true;
    for (const line of source.split('\n')) {
      if (!first) {
        await page.keyboard.press('Enter');
        await page.keyboard.press('Shift+Home');
      }
      await page.keyboard.insertText(line);
      first = false;
    }
  } else await page.keyboard.insertText(source);
  await waitFor(async () => (await code()).replace(/\r/g, '') === source.trimEnd(), 'typed source in Monaco');
}

async function saved(ext, pattern) {
  const file = await waitFor(() => {
    if (!fs.existsSync(projects)) return false;
    for (const name of fs.readdirSync(projects)) {
      if (!name.endsWith('.' + ext)) continue;
      const file = join(projects, name);
      const raw = fs.readFileSync(file, 'utf8');
      const source = (ext === 'kum' ? raw.replace(/^\uFEFF/, '') : raw).replace(/\r/g, '').trimEnd();
      if (typeof pattern === 'string' ? source === pattern : pattern.test(source)) return file;
    }
  }, 'a UTF-8 ' + ext + ' file in the test home', 4500);
  await activeTab().filter({ hasText: basename(file) }).waitFor({ timeout: 4200 });
  return file;
}
async function finishRun(name, text, timeout, useShortcut = false) {
  if (useShortcut) {
    await focusCode();
    await waitFor(() => control('run').isEnabled(), 'an enabled Run command');
    await page.keyboard.press('Control+F5');
  } else {
    await control('run').click();
  }
  await terminal().waitFor({ timeout: 4500 });
  await expectOutput(text, timeout);
  await expectOutput('Программа выполнена.');
  await expectOutput('Enter — закрыть результат.');
  await capture(name);
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden', timeout: 4500 });
}
const cppSource = '#include <iostream>\nint main() { std::cout << "Привет!" << std::endl; }';
async function python() {
  for (const id of ['new', 'open', 'save', 'language', 'run']) await hover(id, id === 'run' ? 'hover-run' : null);
  pass('Native editor actions are visible, labelled in Russian and reachable with the mouse');
  await typeProgram('name = "Космос"\nprint(name)');
  await control('save').click();
  const original = await saved('py', /name = "Космос"/);
  assert.equal(basename(original), 'main.py');
  await finishRun('python', 'Космос');
  await checkSavedTabs([original]);
  pass('Type, save and run Python from the native editor toolbar');
  return original;
}
async function switchLanguages(original) {
  const files = [original];
  const cases = [
    ['javascript', 'js', 'console.log("Текст сохранён");', 'Текст сохранён'],
    ['typescript', 'ts', 'const points: number = 10;\nconsole.log("Баллы", points);', 'Баллы 10'],
    ['cpp', 'cpp', cppSource, 'Привет!'],
    ['kumir', 'kum', 'алг Сумма\nнач\n    цел а, б\n    а := 18\n    б := 24\n    вывод "Ответ ", а + б, нс\nкон', 'Ответ 42'],
    ['sql', 'sql', "SELECT 'Итого ' || (7 + 8);", 'Итого 15'],
    ['html', 'html', '<!doctype html>\n<meta charset="utf-8">\n<h1>Моя страница</h1>'],
  ];
  for (const [id, ext, source, result] of cases) {
    await language(id);
    await typeProgram(source);
    if (id === 'javascript') {
      await language('python', false);
      await expectCode(/Космос/, 'the previously saved Python program');
      await language(id, false);
      await expectCode(/Текст сохранён/, 'the unsaved JavaScript draft after switching back');
      assert.ok(!fs.readdirSync(projects).some(file => file.endsWith('.js')));
      await capture('draft');
      pass('Switch away from unsaved JavaScript and recover the edits before the first save');
    }
    if (result) {
      await finishRun(id, result, id === 'cpp' ? 110000 : 15000, id === 'javascript');
      pass('Run ' + id + ' without a file prompt using ' + (id === 'javascript' ? 'Ctrl+F5' : 'the native toolbar'));
    } else {
      await control('save').click();
      await capture('html');
      pass('Save an HTML page without launching an external browser');
    }
    const file = await saved(ext, source);
    assert.equal(basename(file), id === 'html' ? 'index.html' : id === 'sql' ? 'query.sql' : 'main.' + ext);
    files.push(file);
  }
  await checkSavedTabs(files);
  await page.locator('.part.editor .tab').filter({ hasText: /\.js\b/ }).first().click();
  await expectLanguage('javascript');
  await expectCode(/Текст сохранён/, 'saved JavaScript contents after tab switching');
  await language('python', false);
  await activeTab().filter({ hasText: basename(original) }).waitFor({ timeout: 4200 });
  await expectCode(/Космос/, 'Python contents after switching languages');
  pass('Switching tabs or selecting a language restores the saved contents');
}
async function chooseFile(name) {
  assert.equal(name, basename(name));
  const target = join(projects, name);
  const input = picker();
  await input.waitFor({ timeout: 3200 });
  await input.press('Control+a');
  await page.keyboard.insertText(target);
  await waitFor(async () => (await input.inputValue()).toLowerCase() === target.toLowerCase(),
    'a path under the isolated Documents folder', 2000);
  await delay(400);
  await input.press('Enter');
  await input.waitFor({ state: 'hidden', timeout: 3800 });
  await activeTab().filter({ hasText: name }).waitFor({ timeout: 3800 });
  return target;
}
async function checkFiles(original) {
  await keyInEditor('Control+Shift+s');
  const copy = await chooseFile('проект 7А.py');
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(original, 'utf8'));
  pass('Save As creates a named copy and leaves the original intact');

  await control('new').click();
  await waitFor(async () => (await code()) === '' && !(await activeTab().innerText()).includes('.py'),
    'a blank Python file', 4000);
  await expectLanguage('python');
  await finishRun('empty-run', 'Программа выполнена.');
  pass('New keeps the language and a blank draft runs without a save prompt');

  const source = 'import time\nfrom pathlib import Path\nprint("Жду остановки")\ntime.sleep(6)\n' +
    'Path(__file__).with_name("still-running.txt").write_text("alive")\n';
  const file = 'проверка 8Б.py';
  fs.writeFileSync(join(projects, file), source, { flag: 'wx' });
  await control('open').click();
  await chooseFile(file);
  await waitFor(async () => (await code()).includes('Жду остановки'), 'an existing file from the test home');
  await control('run').click();
  await expectOutput('Жду остановки');
  await control('stop').waitFor();
  const started = Date.now();
  await hover('stop');
  await capture('running');
  await control('stop').click();
  await terminal().waitFor({ state: 'hidden', timeout: 4500 });
  await delay(Math.max(0, 7400 - (Date.now() - started)));
  assert.ok(!fs.existsSync(join(projects, 'still-running.txt')), 'Child continued after Stop');
  pass('Open a Cyrillic file and stop the process, including its Python child');
  await keyInEditor('Control+Alt+h');
  const home = await startFrame();
  await home.locator('[data-action="resume"]').click();
  await activeTab().filter({ hasText: file }).waitFor({ timeout: 4500 });
  await expectCode(/Жду остановки/, 'the previous file after using Resume');
  pass('Ctrl+Alt+H opens Start and Resume returns to the last file');
}
const oldFile = join(projects, 'main.py');
const oldContents = 'print("Прежняя работа")\n';
const secondProgram = /print\("Второй пример"\)/;
async function keyInEditor(key) {
  await focusCode();
  await waitFor(() => control('run').isEnabled(), 'editor ready for ' + key, 3500);
  await page.keyboard.press(key);
}
async function exitPicker(key) {
  await keyInEditor(key);
  await picker().waitFor({ timeout: 3500 });
  await page.keyboard.press('Escape');
  await picker().waitFor({ state: 'hidden', timeout: 3000 });
  await waitFor(() => control('run').isEnabled(), 'editor after cancelling ' + key, 3500);
  await expectCode(secondProgram, 'unchanged draft after cancelling ' + key);
  await activeTab().and(page.locator('.dirty')).waitFor({ timeout: 3000 });
}
async function edges() {
  updateSettings({ 'files.simpleDialog.enable': true });
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(oldFile, oldContents, { flag: 'wx' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await control('language').press('Enter');
  const list = page.locator('.monaco-select-box-dropdown-container:visible');
  await list.waitFor({ timeout: 3200 });
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'hidden', timeout: 3200 });
  await expectLanguage('python');
  pass('Open the native language picker with Enter and leave it with Escape');

  await language('cpp');
  await typeProgram(cppSource);
  const cpp = /int main\(\)[\s\S]*std::cout/;
  await finishRun('edges-cpp', 'Привет!', 110000, true);
  const cppFile = await saved('cpp', cpp);
  await checkSavedTabs([cppFile]);
  pass('Switch a clean Python tab to C++ and compile with Ctrl+F5');

  await keyInEditor('Control+n');
  await expectLanguage('cpp');
  await expectCode(/^$/, 'a new C++ draft with Ctrl+N');
  await language('python');
  await editorLayout('narrow', 640, 600);
  await typeProgram('print("Новая работа")');
  const firstProgram = /print\("Новая работа"\)/;
  pass('Create a C++ draft with Ctrl+N, switch it to Python and type at 640×600');
  await keyInEditor('Control+s');
  const first = await saved('py', firstProgram);
  assert.equal(first, join(projects, 'main-2.py'));
  assert.equal(fs.readFileSync(oldFile, 'utf8'), oldContents);
  await checkSavedTabs([cppFile, first]);
  pass('Ctrl+S saves main-2.py beside main.py without overwriting it');
  await finishRun('edges-python', 'Новая работа', 15000, true);
  pass('Switch a clean C++ draft back to Python and run with Ctrl+F5');

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('.part.editor .tab').filter({ hasText: basename(cppFile) }).first().click();
  await expectLanguage('cpp');
  await keyInEditor('Control+w');
  await checkSavedTabs([first]);
  await expectLanguage('python');
  await keyInEditor('Control+w');
  await onlyStart();
  await capture('back-at-start');
  await page.keyboard.press('Control+n');
  await expectLanguage('python');
  await typeProgram('print("Второй пример")');
  pass('Close the last tab and create a fresh editable file with Ctrl+N');
  const before = fs.readdirSync(projects).sort();
  await exitPicker('Control+o');
  await exitPicker('Control+Shift+s');
  assert.deepEqual(fs.readdirSync(projects).sort(), before);
  pass('Escape cancels Open and Save As without losing edits or creating a file');
  await keyInEditor('Control+s');
  const second = await saved('py', secondProgram);
  await checkSavedTabs([second]);
  assert.equal(fs.readFileSync(oldFile, 'utf8'), oldContents);
  assert.match(fs.readFileSync(first, 'utf8'), firstProgram);
  await capture('saved-after-cancel');
  // VS Code can keep a closed editor's text model cached. The language
  // dropdown must select an open tab, even if the cached one is more recent.
  await control('open').click();
  await chooseFile(basename(first));
  await expectCode(firstProgram, 'reopened first Python program');
  await language('javascript');
  await typeProgram('console.log(42)');
  await keyInEditor('Control+s');
  const js = await saved('js', 'console.log(42)');
  await checkSavedTabs([second, first, js]);
  await tabList().filter({ hasText: basename(first) }).click({ button: 'middle' });
  await checkSavedTabs([second, js]);
  await expectLanguage('javascript');
  await language('python', false);
  await expectCode(secondProgram, 'the remaining Python program after closing the other tab');
  await checkSavedTabs([second, js]);
  await tabList().filter({ hasText: basename(js) }).click({ button: 'middle' });
  await checkSavedTabs([second]);
  pass('After closing the more recent Python file in the background, the language picker selects the remaining tab');
}
async function relaunch() {
  const restored = await saved('py', secondProgram);
  await checkSavedTabs([restored]);
  await expectCode(secondProgram, 'restored program after a clean restart');
  assert.equal(fs.readFileSync(oldFile, 'utf8'), oldContents);
  await editorLayout('relaunch', 1280, 720);
  pass('A second launch restores the last program without opening an extra draft');
}
async function close(browser) {
  await focusCode();
  await page.keyboard.press('Control+Shift+w').catch(err => {
    if (!page.isClosed()) throw err;
  });
  // On slow machines a progress dialog can flash while the terminal shuts
  // down. Record its text and require the window to close without input.
  const until = Date.now() + 8000;
  while (!page.isClosed() && Date.now() < until) {
    const text = await dialog().allInnerTexts().catch(() => []);
    if (text.length) report.exitDialog = text.join(' ').replace(/\s+/g, ' ').slice(0, 360);
    await delay(100);
  }
  assert.ok(page.isClosed(), 'Window did not close on its own: ' + (report.exitDialog || 'no dialog'));
  await browser.close();
  pass(mode === 'dirty-exit' ? 'Close the actual window with a modified untitled buffer' :
    mode === 'factory' ? 'Close the untouched Python tab without any save prompt' :
    'The window closes without pending edits');
}
// -LastTab intentionally keeps the same Playwright Page through every close.
// Attaching to a new window here would mask the original window-closing defect.
const lastSource = 'print("Последний файл 7А")';
const tabList = () => page.locator('.part.editor .tab');
const startTab = () => tabList().filter({ hasText: 'Начало' });
const dialog = () => page.locator('.monaco-dialog-box:visible');
function sameWindow() {
  assert.ok(!page.isClosed(), 'Closing a tab closed the workbench window');
  const workbenches = page.context().pages().filter(p => p.url().includes('workbench.html'));
  assert.ok(workbenches.length === 1 && workbenches[0] === page, 'The workbench window changed');
}
async function closeTabButton() {
  const tab = activeTab();
  await tab.hover();
  await tab.locator('.tab-actions .action-label:visible').and(page.locator(
    '.codicon-close, .codicon-close-dirty, [aria-label*="Закрыть"], [aria-label*="Close"]'
  )).first().click({ timeout: 3500 });
}
async function confirmClose(choice) {
  const labels = {
    cancel: /^(?:Отмена|Отменить|Cancel)/i,
    save: /^(?:Сохранить|Save)/i,
    discard: /^(?:Не сохранять|Don['’]t Save|Discard)/i,
  };
  await dialog().waitFor({ timeout: 4000 });
  await capture('confirm-' + choice);
  await dialog().getByRole('button', { name: labels[choice] }).click({ timeout: 3000 });
  await dialog().waitFor({ state: 'hidden', timeout: 4000 });
  sameWindow();
}
async function onlyStart() {
  await startTab().waitFor({ timeout: 5500 });
  const frame = await startFrame();
  await waitFor(async () => await tabList().count() === 1, 'one Start tab', 3200);
  sameWindow();
  assert.ok(!(await dialog().isVisible()), 'Unexpected dialog after closing a tab');
  return frame;
}
async function blankFromHome(frame, id) {
  await languageButton(frame, id).click();
  await expectLanguage(id);
  await startTab().waitFor({ state: 'detached', timeout: 3500 });
  await expectCode(/^$/, 'empty ' + id + ' draft');
  assert.equal(await tabList().count(), 1);
}
async function saveOnClose() {
  const result = await waitFor(async () => {
    if (await picker().isVisible()) return 'picker';
    if (await startTab().isVisible()) return 'direct';
  }, 'a file picker or Start after Save', 5500);
  if (result === 'picker') {
    // The normal chooseFile helper expects an open editor. Save-on-close
    // instead returns directly to Start, so verify the destination first.
    const input = picker();
    const target = join(projects, 'Моя программа 7А.py');
    await input.press('Control+a');
    await page.keyboard.insertText(target);
    await waitFor(async () => (await input.inputValue()).toLowerCase() === target.toLowerCase(),
      'the isolated save destination', 2500);
    await delay(400);
    assert.equal((await input.inputValue()).toLowerCase(), target.toLowerCase());
    await input.press('Enter');
    await input.waitFor({ state: 'hidden', timeout: 4000 });
  }
  report.saveOnClose = result;
}
function lastFile() {
  // Only inspect files in this run's dedicated, initially empty projects folder.
  const entries = fs.readdirSync(projects, { withFileTypes: true });
  assert.equal(entries.length, 1, 'Expected exactly one saved program');
  assert.ok(entries[0].isFile() && /\.py$/i.test(entries[0].name));
  const file = join(projects, entries[0].name);
  assert.equal(fs.readFileSync(file, 'utf8').trimEnd(), lastSource);
  return file;
}
async function onlyProgram(file) {
  await expectLanguage('python');
  await activeTab().filter({ hasText: basename(file) }).waitFor({ timeout: 4200 });
  await waitFor(async () => await code() === lastSource, 'the saved Python program', 4000);
  // Allow delayed tab-change handlers to finish before excluding an extra Start.
  await delay(650);
  await checkSavedTabs([file]);
  assert.equal(await startTab().count(), 0);
  sameWindow();
}
async function lastTab() {
  updateSettings({ 'files.simpleDialog.enable': true });
  fs.mkdirSync(projects, { recursive: true });
  assert.deepEqual(fs.readdirSync(projects), []);
  await typeProgram(lastSource);
  await activeTab().and(page.locator('.dirty')).waitFor({ timeout: 3500 });
  const original = await activeTab().innerText();
  await page.keyboard.press('Control+w');
  await confirmClose('cancel');
  await expectLanguage('python');
  await activeTab().and(page.locator('.dirty')).waitFor({ timeout: 3500 });
  assert.equal(await activeTab().innerText(), original);
  assert.equal(await tabList().count(), 1);
  assert.equal(await code(), lastSource);
  assert.deepEqual(fs.readdirSync(projects), []);
  pass('Cancel keeps the same unsaved Python tab and all its text after Ctrl+W');

  await closeTabButton();
  await confirmClose('save');
  await saveOnClose();
  let home = await onlyStart();
  const file = lastFile();
  await capture('start-after-save');
  await home.locator('[data-action="resume"]').click();
  await onlyProgram(file);
  pass('Save from the last tab returns to Start in the same window and Resume restores the program');

  await language('javascript');
  assert.equal(await tabList().count(), 2);
  assert.equal(await startTab().count(), 0);
  await capture('two-languages');
  await closeTabButton();
  await onlyProgram(file);
  pass('Closing one of two languages leaves the other editor active without Start');

  await focusCode();
  await page.keyboard.press('Control+w');
  home = await onlyStart();
  pass('Closing a saved file with Ctrl+W returns to Start');
  await blankFromHome(home, 'python');
  await closeTabButton();
  home = await onlyStart();
  assert.equal(lastFile(), file);
  pass('Closing an untouched draft returns to Start without a prompt or a new file');

  await blankFromHome(home, 'javascript');
  await typeProgram('console.log("Одноразовый текст");');
  await page.keyboard.press('Control+w');
  await confirmClose('discard');
  await onlyStart();
  assert.equal(lastFile(), file);
  pass('Discard closes only the temporary JavaScript draft and preserves the saved Python program');

  await closeTabButton();
  await delay(700);
  sameWindow();
  await capture('after-start-close');
  if (!(await startTab().isVisible())) {
    const link = page.locator('.part.statusbar .statusbar-item:visible').filter({ hasText: 'Начало' }).first();
    if (await link.isVisible()) await link.click();
    else await page.keyboard.press('Control+Alt+h');
  }
  home = await onlyStart();
  await home.locator('[data-action="resume"]').click();
  await onlyProgram(file);
  await capture('before-window-exit');
  pass('The window stays alive after closing Start and the previous file is still accessible');
}
async function lastTabRelaunch() {
  await editor().locator('.view-lines').waitFor({ timeout: 25000 });
  await onlyProgram(lastFile());
  checkExtensions();
  await capture('last-tab-relaunch');
  pass('A normal window exit and restart restore only the saved Python file');
}

// -DirectFile opens one synthetic file from a different portable installation.
// Keep the original window and never grant trust to a workspace or a directory.
const directRun = () => page.locator(
  '.part.editor .editor-actions .action-label[aria-label*="Запустить"]:visible'
).first();
async function directClick(number) {
  sameWindow();
  assert.ok(!(await terminal().isVisible()), 'Previous output is still open');
  assert.ok(!(await dialog().isVisible()), 'A dialog was left open before clicking Run');
  const button = directRun();
  await button.waitFor({ timeout: 5000 });
  const result = { click: number, outcome: 'disabled' };
  report.directFile.push(result);
  const ready = await waitFor(async () => (await button.getAttribute('aria-disabled')) !== 'true',
    'enabled Run button', 3500).catch(() => false);
  if (ready) {
    await button.click({ timeout: 4000 });
    result.outcome = await waitFor(async () => {
      if (await dialog().isVisible()) return 'prompt';
      if (await terminal().isVisible()) return 'terminal';
      const notice = await page.locator('.notification-toast:visible').allTextContents();
      if (notice.some(text => /Запуск отключён|ограниченном режиме|доверенную папку/i.test(text))) return 'blocked';
    }, 'permission prompt or fresh terminal', 5500).catch(() => 'no response');
  }
  await delay(350);
  result.notices = (await page.locator('.notification-toast:visible').allTextContents())
    .map(line => line.trim().slice(0, 300));
  if (await dialog().isVisible()) result.dialog = (await dialog().innerText()).replace(/\s+/g, ' ');
  if (await terminal().isVisible()) result.output = (await output()).trim().slice(0, 350);
  await capture('direct-click-' + number);
  return result;
}
async function directResult(number, expected = '1') {
  await terminal().waitFor({ timeout: 7000 });
  await expectOutput('Программа выполнена.', 6500);
  await expectOutput('Enter — закрыть результат.', 3000);
  const rows = (await output()).split(/\r?\n/).map(s => s.trim());
  assert.equal(rows.filter(row => row === expected).length, 1, 'Expected exactly one line containing ' + expected);
  await capture('direct-output-' + number);
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden', timeout: 4000 });
}
async function directFile() {
  report.directFile = [];
  const file = join(root, '1.108.3', 'data', 'Projects', 'Программа.py');
  await page.setViewportSize({ width: 1366, height: 800 });
  await activeTab().filter({ hasText: basename(file) }).waitFor({ timeout: 25000 });
  await expectCode(/^print\(1\)$/, 'the standalone Python file');
  await directRun().waitFor({ timeout: 12000 });
  await capture('direct-open');
  await checkSavedTabs([file]);
  checkExtensions();
  pass('Open an external Python file directly with a fresh profile and normal workspace trust');

  await delay(500);
  assert.ok(!(await terminal().isVisible()) && !(await dialog().isVisible()));
  pass('Opening a program alone never starts it or asks for permission');
  for (const n of [1, 2]) {
    const attempt = await directClick(n);
    assert.equal(attempt.outcome, 'terminal', 'Run was not immediate: ' + JSON.stringify(attempt));
    await directResult(n);
    assert.equal(fs.readFileSync(file, 'utf8').trimEnd(), 'print(1)');
    sameWindow();
    pass('Click ' + n + ' runs the original Cyrillic filename and prints 1 without a prompt');
  }
}

async function directSibling() {
  const file = join(root, '1.108.3', 'data', 'Projects', 'main.py');
  await activeTab().filter({ hasText: basename(file) }).waitFor({ timeout: 25000 });
  await expectCode(/^print\(2\)$/, 'a second standalone program');
  await directRun().waitFor({ timeout: 12000 });
  await checkSavedTabs([file]);
  checkExtensions();
  await typeProgram('print(22)');
  await page.keyboard.press('Control+F5');
  await directResult('hotkey', '22');
  assert.equal(fs.readFileSync(file, 'utf8'), 'print(22)');
  pass('In a new window Ctrl+F5 saves and runs edits to main.py without a prompt');

  await closeTabButton();
  await blankFromHome(await onlyStart(), 'python');
  await typeProgram('print(333)');
  await page.keyboard.press('Control+F5');
  await directResult('new', '333');
  const draft = await saved('py', 'print(333)');
  assert.equal(draft, join(projects, 'main.py'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'print(22)');
  pass('After closing a file, a new Python draft runs as main.py and keeps the original intact');
}

async function protectedFile() {
  const file = join(root, '1.108.3', 'data', 'Projects', 'Программа.py');
  await activeTab().filter({ hasText: basename(file) }).waitFor({ timeout: 25000 });
  await expectCode(/^print\(1\)$/, 'standalone program in Restricted Mode');
  await directRun().waitFor({ timeout: 12000 });
  await checkSavedTabs([file]);
  checkExtensions();
  if (mode === 'protected-zone') {
    assert.match(fs.readFileSync(file + ':Zone.Identifier', 'ascii'), /ZoneId=3/);
  } else {
    assert.equal(JSON.parse(fs.readFileSync(join(profile,'User','settings.json'), 'utf8'))['security.workspace.trust.emptyWindow'], false);
  }
  report.directFile = [];
  const attempt = await directClick(1);
  assert.equal(attempt.outcome, 'prompt', 'A restricted file started a program');
  assert.match(attempt.dialog, /Запуск отключён в ограниченном режиме/);
  assert.doesNotMatch(attempt.dialog, /Доверять и запустить/);
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'hidden', timeout: 4000 });
  await delay(800);
  assert.ok(!(await terminal().isVisible()));
  assert.equal(fs.readFileSync(file, 'utf8').trimEnd(), 'print(1)');
  pass(mode === 'protected-zone' ? 'A Windows zone marker keeps a standalone file restricted' :
    'An explicit restriction on empty windows is respected');
}

const textButtons = () => page.locator('.titlebar-right .light-text-size button');
const zoomSource = 'a = 3\nb = 4\nprint(a + b)';
async function expectPercent(value) {
  await waitFor(async () => await textButtons().nth(1).innerText() === value + '%', value + '% text', 3000);
}
async function zoomTest() {
  const size = () => editor().locator('.view-lines').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const buttons = textButtons();
  const less = buttons.first(), reset = buttons.nth(1), more = buttons.last();
  if (mode === 'zoom-relaunch') {
    await editor().locator('.view-lines').waitFor({ timeout: 25000 });
    await expectLanguage('python');
    await saved('py', zoomSource);
    await expectPercent(120);
    const large = await size();
    await reset.click();
    await expectPercent(100);
    await waitFor(async () => await size() < large, 'restored normal font size');
    pass('Editor text zoom persists and can be reset after a restart');
    return;
  }
  const frame = await startFrame();
  const scale = () => page.evaluate(() => devicePixelRatio);
  const initial = await scale();
  const wheel = async (target, delta, expected, ctrl = true) => {
    await target.hover();
    if (ctrl) await page.keyboard.down('Control');
    try { await page.mouse.wheel(0, delta); }
    finally { if (ctrl) await page.keyboard.up('Control'); }
    await delay(350);
    await waitFor(async () => Math.abs((await scale()) / initial - expected) < 0.02,
      'Ctrl+wheel scale ' + expected + ' (actual ' + await scale() + ', initial ' + initial + ')', 3000);
  };
  await expectPercent(100);
  await wheel(languageButton(frame, 'python'), -120, 1.2);
  await capture('zoom-start');
  await wheel(languageButton(frame, 'python'), 120, 1);
  pass('Ctrl+wheel changes the whole window over the Start webview and can be reversed');
  await blankFromHome(frame, 'python');
  await typeProgram(zoomSource);
  const normal = await size();
  await wheel(editor(), -120, 1, false);
  await wheel(editor(), -120, 1.2);
  await expectPercent(100);
  assert.equal(await size(), normal);
  await wheel(page.locator('.part.activitybar:visible').first(), 120, 1);
  pass('Ordinary wheel leaves the scale alone and Ctrl+wheel over code keeps text zoom independent');
  await page.setViewportSize({ width: 1366, height: 800 });
  const desktopScale = await scale();
  assert.equal(await buttons.count(), 3);
  assert.match(await less.getAttribute('aria-label'), /Уменьшить/);
  assert.match(await reset.getAttribute('aria-label'), /Вернуть/);
  await more.hover();
  await page.locator('.monaco-hover:visible').filter({ hasText: 'Увеличить текст программы' }).first().waitFor({ timeout: 3500 });
  await more.click();
  await expectPercent(110);
  await waitFor(async () => await size() > normal, 'larger editor font', 3000);
  await less.click();
  await expectPercent(100);
  await less.focus();
  await page.keyboard.press('Enter');
  await expectPercent(90);
  await waitFor(async () => await size() < normal, 'smaller editor font', 3000);
  await reset.click();
  await expectPercent(100);
  assert.ok(Math.abs((await scale()) - desktopScale) < 0.01);
  const position = await more.boundingBox();
  pass('Russian button labels, tooltip, mouse, keyboard and reset work independently of UI zoom');
  await editorLayout('zoom-small', 640, 600);
  for (const button of [less, reset, more]) await button.click({ trial: true, timeout: 3000 });
  await more.click();
  await more.click();
  await expectPercent(120);
  assert.equal(await code(), zoomSource);
  await editorLayout('zoom-editor', 1366, 800);
  await finishRun('zoom-output', '7');
  assert.equal(basename(await saved('py', zoomSource)), 'main.py');
  assert.ok(Math.abs((await more.boundingBox()).x - position.x) < 2, 'Resizing text or saving a draft shifted the zoom buttons');
  pass('At 640px all three buttons work and the enlarged Python program still saves and runs');
  // Give the shared process time to rescan built-ins before checking the
  // cache. Exercise a visible command in the workbench independently of it.
  await delay(Math.max(0, 9000 - (Date.now() - start)));
  checkExtensions();
  await focusCode();
  await page.keyboard.press('F1');
  await picker().waitFor({ timeout: 3500 });
  await page.keyboard.insertText('Очистить кэш схемы');
  const command = page.locator('.quick-input-widget:visible .monaco-list-row:visible')
    .filter({ hasText: 'Очистить кэш схемы' }).first();
  await command.waitFor({ timeout: 4000 });
  assert.doesNotMatch(await command.innerText(), /Clear Schema Cache/i);
  await capture('zoom-commands');
  await page.keyboard.press('Escape');
  await picker().waitFor({ state: 'hidden', timeout: 3000 });
  pass('After background scans the command palette shows the localized JSON command without an English subtitle');
}

async function main() {
  const browser = await connect();
  if (mode === 'terminal') {
    await startFrame();
    const prompt = page.locator('.part.statusbar .statusbar-item:visible').filter({ hasText: 'Терминал' }).first();
    assert.ok(!(await terminal().isVisible()) && !fs.existsSync(projects));
    await prompt.click();
    await expectOutput(basename(projects) + '>', 9500);
    await require('./terminal-ui.cjs').send(page, terminal, 'exit');
    await terminal().waitFor({ state: 'hidden', timeout: 6000 });
    await startFrame();
    pass('Start opens a shell on demand and remains visible when it exits');
  }
  if (mode === 'zoom' || mode === 'zoom-relaunch') {
    await zoomTest();
  } else if (mode.startsWith('protected-')) {
    await protectedFile();
  } else if (mode === 'direct-file') {
    await directFile();
  } else if (mode === 'direct-sibling') {
    await directSibling();
  } else if (mode === 'recover' || mode === 'recover-after-interrupt') {
    await editor().locator('.view-lines').waitFor({ timeout: 25000 });
    await expectLanguage('python');
    await waitFor(async () => await code() === lastSource, 'restored unsaved Python draft');
    assert.equal(await tabList().count(), 1);
    await activeTab().and(page.locator('.dirty')).waitFor({ timeout: 3500 });
    await capture('recovered');
    await focusCode();
    await page.keyboard.press('Control+w');
    await confirmClose('discard');
    const frame = await onlyStart();
    await blankFromHome(frame, 'python');
    pass((mode === 'recover' ? 'Window restart' : 'Restart after an abrupt process exit') +
      ' restores the exact unsaved Python buffer before any action');
  } else if (mode === 'last-tab-relaunch') {
    await lastTabRelaunch();
  } else if (mode === 'relaunch') {
    await relaunch();
    checkExtensions();
  } else {
    await startPage();
    if (mode === 'economy-tools') {
      const error = () => editor().locator('.squiggly-error').first();
      for (const [id, ext, invalid, valid] of [
        ['python', 'py', 'if True\n    print(42)', 'print(42)'],
        ['kumir', 'kum', 'алг Тест\nнач\n    вывод 21 +\nкон', 'алг Тест\nнач\n    вывод 21 * 2, нс\nкон'],
      ]) {
        if (id !== 'python') await language(id);
        await typeProgram(invalid);
        await delay(1350);
        assert.equal(await error().isVisible(), false, 'defer checks until save in economy mode');
        await page.keyboard.press('Control+s');
        await saved(ext, invalid);
        await error().waitFor({ timeout: 6200 });
        await typeProgram(valid);
        await error().waitFor({ state: 'hidden', timeout: 2300 });
        await finishRun('economy-' + id, '42', 9800);
        pass('Economy ' + id + ' syntax check waits for Save, clears stale results and keeps Run');
      }
    } else if (mode.startsWith('measure-')) {
      await language('typescript');
      await typeProgram('const result: number = 6 * 7; console.log("Ответ", result);');
      await finishRun('measure-ts', 'Ответ 42', 16000);
      await delay(6500);
      const { execFileSync } = require('node:child_process');
      report.memory = JSON.parse(execFileSync('pwsh', ['-NoProfile', '-File',
        join(__dirname, 'measure.ps1'), '-RootPid', process.argv[8]], { windowsHide: true, encoding: 'utf8' }));
      pass(JSON.stringify({ mode, startPageMs: report.startPageMs, memory: report.memory }));
    } else if (mode === 'actors' || mode === 'features' || mode === 'session' || mode === 'library' || mode === 'terminal') {
      await require('./' + mode + '-ui.cjs')({ page, control, runArrow, editor, terminal, expectOutput, output,
        waitFor, capture, pass, delay, typeProgram, saved, activeTab, focusCode, projects, profile,
        picker, updateSettings, finishRun, language, code });
    } else if (mode === 'dirty-exit' || mode === 'interrupt') {
      await typeProgram(lastSource);
      await activeTab().and(page.locator('.dirty')).waitFor({ timeout: 3500 });
      await delay(400);
      assert.equal(await code(), lastSource);
      await capture('before-dirty-exit');
      if (mode === 'interrupt') {
        const base = join(profile, 'Backups');
        await waitFor(() => {
          if (!fs.existsSync(base)) return false;
          return fs.readdirSync(base, { recursive: true, withFileTypes: true })
            .some(item => item.isFile() && basename(item.parentPath) === 'untitled' &&
              fs.readFileSync(join(item.parentPath, item.name), 'utf8').includes(lastSource));
        }, 'the complete UTF-8 draft in the disposable profile backup', 20000);
        assert.ok(!fs.existsSync(projects));
        pass('An unsaved draft reaches local backup without creating a project file');
        return; // simple.ps1 interrupts this PID instead of closing the window.
      }
    } else if (mode === 'last-tab') {
      await lastTab();
    } else if (mode === 'run-menu') {
      await runMenu();
    } else if (mode === 'factory') {
      assert.ok(!fs.existsSync(projects), 'A blank launch created a project directory');
    } else if (mode === 'edges') {
      await edges();
    } else {
      const original = await python();
      await switchLanguages(original);
      await checkFiles(original);
    }
  }
  await close(browser);
  checkLogs();
}
function finish() {
  report.durationMs = Date.now() - start;
  report.ok = report.errors.length === 0;
  const filename = ['zoom-relaunch', 'relaunch', 'last-tab-relaunch', 'recover', 'recover-after-interrupt', 'direct-sibling'].includes(mode) ? 'report-relaunch.json' : 'report.json';
  fs.writeFileSync(join(root, filename), JSON.stringify(report, null, 2) + '\n');
  process.exit(report.ok ? 0 : 1);
}
const guard = setTimeout(() => {
  report.errors.push('Overall UI timeout');
  finish();
}, 300000);
main().catch(async err => {
  console.error(err);
  report.errors.push(err.message.slice(0, 520));
  if (page && !page.isClosed()) {
    await capture('failure').catch(() => {});
    report.state = await page.evaluate(() => ({
      tabs: [...document.querySelectorAll('.part.editor .tab')].map(tab => tab.innerText),
      dirtyTabs: [...document.querySelectorAll('.part.editor .tab.dirty')].map(tab => tab.innerText),
      language: document.getElementById('status.editor.mode')?.innerText,
      actions: [...document.querySelectorAll('.part.editor .editor-actions .action-label')]
        .map(button => button.getAttribute('aria-label')),
      dropdown: [...document.querySelectorAll('.part.editor .editor-actions select')].map(e => ({
        label: e.getAttribute('aria-label'), value: e.value, selected: e.selectedIndex, cls: e.className,
      })),
    })).catch(() => undefined);
  }
}).finally(() => {
  clearTimeout(guard);
  finish();
});
