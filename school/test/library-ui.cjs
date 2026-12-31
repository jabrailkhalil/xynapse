'use strict';

// simple.ps1 -Library uses a new Windows profile, its own project directory
// and the copy of Python that belongs to the tested editor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { basename, dirname, join } = require('node:path');

function fixture(profile, projects) {
  const cache = join(profile, 'CachedProfilesData', '__default__profile__', 'extensions.builtin.cache');
  const { location } = JSON.parse(fs.readFileSync(cache, 'utf8')).input;
  assert.equal(location.scheme, 'file');
  // A freshly serialized URI need not include the cached fsPath property.
  const extensions = location.fsPath || location.path.replace(/^\/([A-Za-z]:\/)/, '$1');
  assert.match(extensions, /^[A-Za-z]:[\\/].*[\\/]resources[\\/]app[\\/]extensions$/i);
  const app = dirname(extensions);
  const python = join(app, 'school', 'python', 'python.exe');
  const source = join(__dirname, 'runtime_windows.py');
  const folder = join(projects, 'Библиотеки 7А');
  fs.mkdirSync(folder, { recursive: true });
  const create = [
    'import json, runpy, sys',
    'from pathlib import Path',
    'fixture = runpy.run_path(sys.argv[1])',
    'wheel = fixture["make_wheel"](Path(sys.argv[2]))',
    'print(json.dumps([str(wheel), fixture["DRAW"]]))',
  ].join('\n');
  const result = execFileSync(python, ['-I', '-B', '-X', 'utf8', '-c', create, source, folder], {
    cwd: folder, windowsHide: true, timeout: 10000, encoding: 'utf8',
  });
  const [wheel, drawing] = JSON.parse(result);
  assert.equal(dirname(wheel), folder);
  assert.ok(fs.statSync(wheel).isFile());
  return { wheel, drawing: drawing.trim() };
}

module.exports = async function testLibrary({
  page, runArrow, editor, waitFor, capture, pass, delay, typeProgram,
  saved, projects, profile, picker, updateSettings, finishRun, terminal, expectOutput,
}) {
  const normal = 'import xylocalcheck\nprint("Ответ", xylocalcheck.answer)';
  const { wheel, drawing } = fixture(profile, projects);
  const destination = join(profile, 'User', 'globalStorage', 'xynapse.school',
    'packages', 'win32-x64', 'xylocalcheck.py');
  assert.ok(!fs.existsSync(destination), 'A test library was already installed');

  // Observe the settings reload before selecting a file. This keeps the test
  // inside the workbench picker instead of opening a native Windows dialog.
  const font = () => editor().locator('.view-lines').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const size = await font() === 15 ? 16 : 15;
  updateSettings({ 'files.simpleDialog.enable': true, 'editor.fontSize': size });
  await waitFor(async () => await font() === size, 'the simplified file dialog setting', 7000);
  await typeProgram(normal);
  await runArrow().click({ timeout: 4500 });
  const install = page.locator('.monaco-menu:visible .action-item')
    .filter({ hasText: 'Установить библиотеку' }).first();
  await install.waitFor({ timeout: 4000 });
  await delay(280);
  await install.click({ timeout: 4000 });
  const offline = page.locator('.quick-input-widget:visible .monaco-list-row:visible')
    .filter({ hasText: 'Из файла .whl' }).first();
  await offline.waitFor({ timeout: 4000 });
  await capture('library-source');
  await offline.click();
  await offline.waitFor({ state: 'hidden', timeout: 4000 });
  const path = picker();
  await path.waitFor({ timeout: 4800 });
  await waitFor(async () => /^[a-z]:[\\/]/i.test(await path.inputValue()), 'a local file chooser', 4800);
  await path.press('Control+a');
  await page.keyboard.insertText(wheel);
  await waitFor(async () => (await path.inputValue()).toLowerCase() === wheel.toLowerCase(), 'the wheel path');
  await delay(400);
  await path.press('Enter');
  await path.waitFor({ state: 'hidden', timeout: 6000 });
  const success = page.locator('.notification-list-item-message:visible')
    .filter({ hasText: 'Установлено ' + basename(wheel) }).first();
  await success.waitFor({ timeout: 24000 });
  assert.equal(fs.readFileSync(destination, 'utf8').trim(), 'answer = 42');
  assert.ok(!fs.existsSync(join(projects, 'xylocalcheck.py')));
  await capture('library-installed');
  pass('Install an offline wheel from the Run menu to the active student profile');

  // Reopening the menu must not contact PyPI or reinstall the wheel.
  await runArrow().click({ timeout: 4500 });
  await install.waitFor({ timeout: 4000 });
  await delay(280);
  await install.click({ timeout: 4000 });
  const rows = page.locator('.quick-input-widget:visible .monaco-list-row:visible');
  const installed = rows.filter({ hasText: 'xylocalcheck' }).first();
  await installed.waitFor({ timeout: 5000 });
  assert.match(await installed.innerText(), /1\.0/);
  await installed.click();
  const remove = rows.filter({ hasText: 'Удалить из профиля' }).first();
  await remove.waitFor({ timeout: 4000 });
  await page.keyboard.press('Escape');
  await remove.waitFor({ state: 'hidden', timeout: 4000 });
  assert.equal(fs.readFileSync(destination, 'utf8').trim(), 'answer = 42');
  pass('Installed libraries show their versions and Escape leaves the profile intact');

  await finishRun('library-import', 'Ответ 42', 10000);
  const program = await saved('py', normal);
  assert.equal(basename(program), 'main.py');
  pass('A newly installed library imports on the very next Python run');
  const { chooseShell, send } = require('./terminal-ui.cjs');
  await chooseShell(page, runArrow);
  await expectOutput(basename(projects) + '>', 8500);
  await send(page, terminal, 'python main.py');
  await expectOutput('Ответ 42', 6500);
  await send(page, terminal, 'exit');
  await terminal().waitFor({ state: 'hidden', timeout: 6000 });
  pass('The prompt starts beside main.py and imports the same installed wheel');

  // Paste pre-indented source without touching the Windows clipboard.
  await editor().locator('.view-lines').click();
  await page.keyboard.press('Control+a');
  await page.evaluate(text => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', {
      bubbles: true, cancelable: true, clipboardData: data,
    }));
  }, drawing);
  await waitFor(async () => {
    const lines = await editor().locator('.view-lines .view-line').allTextContents();
    return lines.join('\n').replace(/\u00a0/g, ' ').trimEnd() === drawing;
  }, 'a pasted Turtle program with its original indentation', 4500);
  await finishRun('library-turtle', 'Tk 9.0.5 drew a square', 12000);
  assert.equal(await saved('py', drawing), program);
  pass('Turtle draws a square on a real Tk canvas, closes the window and returns to a saved file');
};
