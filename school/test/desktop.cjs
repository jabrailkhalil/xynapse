// Invoked by desktop.ps1 with the DevTools endpoint of a disposable Light window.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { dirname, join, resolve, basename } = require('node:path');
const [pw, run, endpoint, profile, exe, version, distribution, mode, graphics, cpp, defaults] =
  process.argv.slice(2);
const { chromium } = require(pw);
const report = { version, distribution, mode, graphics, cpp, defaults, passed: [], screenshots: [], layouts: [] };
const work = join(run, 'Практикум 7А & класс');
const timeout = 20000;
let page;
let home;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function ok(message) {
  console.log('OK', message);
  report.passed.push(message);
}
async function waitFor(fn, name, ms = timeout) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(120);
  }
  throw Error('Timed out waiting for ' + name);
}
async function snap(name) {
  const file = name + '.png';
  await page.screenshot({ path: join(run, file), scale: 'css', timeout: 5000 });
  report.screenshots.push(file);
}
function checkExtensions() {
  const cache = join(profile, 'CachedProfilesData', '__default__profile__');
  const read = (kind) =>
    JSON.parse(fs.readFileSync(join(cache, 'extensions.' + kind + '.cache'), 'utf8')).result;
  const builtins = read('builtin');
  assert.equal(read('user').length, 0);
  const school = builtins.filter((entry) => entry.identifier.id === 'xynapse.school');
  assert.equal(school.length, 1);
  assert.ok(school[0].isBuiltin && school[0].isValid);
  assert.equal(school[0].location.scheme, 'file');
  assert.equal(
    resolve(school[0].location.path.slice(1)).toLowerCase(),
    join(dirname(exe), 'resources', 'app', 'extensions', 'xynapse-school').toLowerCase()
  );
  for (const entry of builtins) {
    assert.doesNotMatch(entry.identifier.id, /xynapse-assistant|\.continue$|\.bvc$/i);
    for (const command of entry.manifest.contributes?.commands || []) {
      assert.doesNotMatch(command.command, /bvc|^xynapse\./i);
    }
  }
  report.schoolVersion = school[0].manifest.version;
  ok('Only the built-in school tools are active. No Assistant, BVC commands or user extensions');
}
async function findHome() {
  return waitFor(async () => {
    for (const frame of page.frames()) {
      if (frame.url().startsWith('vscode-webview:') &&
          await frame.locator('button[data-language="python"]').isVisible().catch(() => false)) {
        return frame;
      }
    }
  }, 'school home', 45000);
}
async function checkLayout(name) {
  await delay(360);
  const layout = await home.evaluate(() => {
    const root = document.documentElement;
    const rects = [...document.querySelectorAll('button[data-language], button[data-lesson]')]
      .filter((button) => button.getClientRects().length)
      .map((button) => button.getBoundingClientRect());
    return {
      theme: document.body.className,
      width: innerWidth,
      height: innerHeight,
      overflow: Math.max(root.scrollWidth - root.clientWidth, document.body.scrollWidth - root.clientWidth),
      clippedButtons: rects.filter((r) => r.left < -1 || r.right > innerWidth + 1).length,
    };
  });
  report.layouts.push(layout);
  await snap(name);
  assert.ok(layout.width > 0 && layout.height > 0);
  assert.ok(layout.overflow <= 1, 'Home scrolls horizontally in ' + name);
  assert.equal(layout.clippedButtons, 0, 'Lesson buttons leave the viewport in ' + name);
}
async function theme(id, className) {
  const p = join(profile, 'User', 'settings.json');
  const values = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  values['workbench.colorTheme'] = id;
  fs.writeFileSync(p, JSON.stringify(values, null, 2));
  await waitFor(() => home.evaluate((cls) => document.body.classList.contains(cls), className),
    'theme ' + className);
  await checkLayout(className);
  ok('School home with theme ' + id);
}
async function checkHome() {
  home = await findHome();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.notifications-toasts.visible .notification-toast').first()
    .waitFor({ state: 'hidden', timeout: 7000 }).catch(() => {});
  assert.doesNotMatch(await home.locator('body').innerText(), /Xynapse Assistant|\bBVC\b|API[\s-]?key/i);
  await checkLayout('home');
  ok('School home opens without an account or provider');
  const views = page.locator('.part.activitybar .composite-bar .action-item:visible');
  assert.equal(await views.count(), 2);
  await views.nth(0).locator('.codicon-explorer-view-icon').waitFor();
  await views.nth(1).locator('.codicon-search-view-icon').waitFor();
  ok('Only Explorer and Search are pinned to the activity bar');
  if (defaults === 'factory') {
    const tabs = page.locator('.part.editor .tab:visible');
    assert.equal(await tabs.count(), 1);
    assert.match(await tabs.first().innerText(), /Уроки/);
    ok('Factory profile opens only the lesson tab without manually skipping welcome pages');
  }
  checkExtensions();
  const languages = ['python', 'javascript', 'typescript', 'sql', 'html'];
  if (cpp !== 'skip') languages.push('cpp');
  for (const lang of languages) {
    await home.locator('button[data-language="' + lang + '"]').click();
    const lessons = home.locator('button[data-lesson]:visible');
    await lessons.first().waitFor();
    assert.ok(await lessons.count() >= 3, 'Expected three lessons for ' + lang);
  }
  await home.locator('button[data-language="python"]').click();
  await home.locator('button[data-lesson="py-hello"]').waitFor();
  ok('Browse lessons in ' + languages.join(', '));
  if (mode !== 'full') return;
  await home.locator('button[data-language="python"]').press('ArrowRight');
  await home.locator('button[data-language="javascript"][aria-selected="true"]:focus').waitFor();
  await home.locator('button[data-language="javascript"]').press('Home');
  await home.locator('button[data-language="python"][aria-selected="true"]:focus').waitFor();
  ok('Navigate the lesson tabs with the keyboard');
  await page.setViewportSize({ width: 1024, height: 660 });
  await checkLayout('compact');
  await page.setViewportSize({ width: 1440, height: 900 });
  ok('Compact viewport keeps language and lesson controls on screen');
  await theme('Default Light Modern', 'vscode-light');
  await theme('Default High Contrast', 'vscode-high-contrast');
  await theme('Default High Contrast Light', 'vscode-high-contrast-light');
  await theme('Xynapse Orbit', 'vscode-dark');
}
const terminal = () => page.locator('.xterm:visible').last();
async function output() {
  return terminal().evaluate((el) => {
    const lines = [...el.querySelectorAll('.xterm-rows > div, .xterm-accessibility-tree > div')];
    return lines.map((row) => row.textContent).join('\n').replace(/\u00a0/g, ' ');
  }, undefined, { timeout: 700 }).catch(() => '');
}
async function expectOutput(marker, ms = timeout) {
  await waitFor(async () => (await output()).includes(marker), 'terminal output ' + marker, ms);
}
async function focusCode(file) {
  await page.locator('.tab.active:visible').filter({ hasText: file }).first().waitFor();
  await page.locator('.part.editor .monaco-editor:visible .view-lines').first().click();
  await delay(150);
}
async function runEditor(marker, ms = timeout) {
  await page.keyboard.press('Control+F5');
  await terminal().waitFor();
  await expectOutput(marker, ms);
}
async function expectSuccess() {
  await expectOutput('Программа выполнена.');
  await expectOutput('Enter — закрыть результат.');
}
async function openLesson() {
  const lessonDir = mode !== 'empty-lesson' ? work
    : distribution === 'portable' ? join(dirname(exe), 'data', 'Projects')
    : join(run, 'home', 'Documents', 'Xynapse Light');
  const target = join(lessonDir, 'hello.py');
  await home.locator('[data-lesson="py-hello"]').click();
  if (mode === 'empty-lesson') {
    // Only accept the IDE's offer to create a lesson in the isolated profile.
    const dialog = page.locator('.monaco-dialog-box:visible');
    await dialog.waitFor();
    assert.ok((await dialog.innerText()).toLowerCase().includes(lessonDir.toLowerCase()),
      'Refusing to create a lesson outside the disposable profile');
    await snap('choose-folder');
    await dialog.getByRole('button', { name: /Создать/i }).first().click();
  }
  await focusCode('hello.py');
  const source = fs.readFileSync(target, 'utf8');
  assert.match(source, /космос/);
  ok('Open the first Python lesson as a local UTF-8 file');
  if (defaults === 'factory') {
    const play = page.locator('.part.editor .editor-actions .action-label.codicon-play:visible');
    await play.waitFor();
    assert.match(await play.getAttribute('aria-label') || '', /Запустить программу/);
    await play.hover();
    await snap('run-button');
    await play.click();
    await expectOutput('Привет, космос!');
  } else {
    await runEditor('Привет, космос!');
  }
  await expectSuccess();
  await snap('python');
  const action = defaults === 'factory' ? 'the editor Run button' : 'Ctrl+F5';
  ok('Run a Python lesson with ' + action + ' and read Cyrillic terminal output');
  if (mode !== 'full') return;

  // Trigger a syntax hint before saving, fix the problem and run the corrected file.
  await focusCode('hello.py');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('if True\n    print(1)');
  const error = page.locator('.part.editor .squiggly-error:visible').first();
  await error.waitFor();
  await page.keyboard.press('F8');
  await page.getByText('Добавь двоеточие в конце строки.', { exact: false }).first().waitFor();
  await snap('diagnostic');
  await page.keyboard.press('Escape');
  await focusCode('hello.py');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('print("Проверка", 21 * 2)');
  await error.waitFor({ state: 'hidden' });
  ok('Explain a missing Python colon in Russian and clear the error after correction');
  await page.keyboard.press('Control+s');
  await waitFor(() => fs.readFileSync(target, 'utf8').includes('Проверка'), 'saved lesson changes');
  await runEditor('Проверка 42');
  await expectSuccess();
  ok('Edit, save and rerun the student file');
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden' });
  ok('Enter closes a completed result');
  await focusCode('hello.py');
  await page.keyboard.press('Control+Alt+h');
  home = await findHome();
  await home.locator('[data-action="resume"]').click();
  await focusCode('hello.py');
  await page.keyboard.press('Control+Alt+h');
  home = await findHome();
  await home.locator('[data-lesson="py-hello"]').click();
  await focusCode('hello-2.py');
  assert.equal(fs.readFileSync(join(work, 'hello-2.py'), 'utf8'), source);
  assert.match(fs.readFileSync(target, 'utf8'), /Проверка/);
  ok('Resume an edited lesson and reopen a fresh copy without overwriting student work');
}
async function openFile(filename, source) {
  assert.equal(basename(filename), filename);
  fs.writeFileSync(join(work, filename), source, { flag: 'wx' });
  const file = page.locator('.explorer-folders-view').getByText(filename, { exact: true }).first();
  await file.dblclick();
  await focusCode(filename);
}
async function exercise(filename, source, marker, ms = timeout) {
  await openFile(filename, source);
  await runEditor(marker, ms);
}
async function languages() {
  fs.writeFileSync(join(work, 'helper.py'), 'price = 150\n', { flag: 'wx' });
  await exercise('Учёт билетов.py',
    'from helper import price\nn = int(input("Сколько билетов? "))\nprint("К оплате", n * price, "рублей")\n',
    'Сколько билетов?');
  await terminal().click();
  await page.keyboard.press('3');
  await page.keyboard.press('Enter');
  await expectOutput('К оплате 450 рублей');
  await expectSuccess();
  await snap('input');
  ok('Python imports a sibling module and reads interactive input in a Unicode path');

  // Use a bounded wait. A surviving Python child would write the marker even
  // if only its terminal (or the launcher) were closed by the stop command.
  await exercise('остановка.py',
    'import time\nfrom pathlib import Path\nprint("Жду остановки")\ntime.sleep(6)\nPath("still-running.txt").write_text("alive")\n',
    'Жду остановки');
  const started = Date.now();
  await terminal().click();
  await page.keyboard.press('Shift+F5');
  await waitFor(async () => !(await terminal().isVisible()), 'Shift+F5 closes the runner terminal', 5000);

  await exercise('старт.js', 'console.log("Ракета", 7 * 9);\n', 'Ракета 63');
  await expectSuccess();
  await snap('javascript');
  ok('JavaScript runs without an external Node on PATH');
  await exercise('полёт.ts', 'const orbit: number = 31;\nconsole.log("Орбита", orbit * 2);\n', 'Орбита 62');
  await expectSuccess();
  await snap('typescript');
  ok('TypeScript runs with a type annotation');
  await exercise('планеты.sql', "CREATE TABLE t(n INTEGER);\nINSERT INTO t VALUES (7), (8);\nSELECT 'Итого ' || sum(n) FROM t;\n", 'Итого 15');
  await expectSuccess();
  await snap('sqlite');
  ok('SQLite executes multiple statements and prints a result');
  await delay(Math.max(0, 7500 - (Date.now() - started)));
  assert.ok(!fs.existsSync(join(work, 'still-running.txt')), 'Python survived Shift+F5');
  ok('Shift+F5 stops the running student program as well as closing its terminal');

  if (cpp !== 'skip') {
    await focusCode('планеты.sql');
    await page.keyboard.press('Control+Alt+h');
    home = await findHome();
    await home.locator('button[data-language="cpp"]').click();
    await home.locator('button[data-lesson="cpp-capsules"]').click();
    await focusCode('capsules.cpp');
    assert.match(fs.readFileSync(join(work, 'capsules.cpp'), 'utf8'), /std::cin/);
    await runEditor('Сколько пассажиров?', 110000);
    await terminal().click();
    await page.keyboard.press('7');
    await page.keyboard.press('Enter');
    await expectOutput('Нужно капсул — 3');
    await expectSuccess();
    await snap('cpp');
    assert.ok(!fs.readdirSync(work).some((file) => /\.(exe|o|obj)$/i.test(file)));
    ok('Reopen lessons, compile C++ in a Unicode path and read input without an external compiler');

    await openFile('пример.cpp', 'int main(){return 0;}\n');
    await page.keyboard.press('Shift+Alt+f');
    await waitFor(async () => {
      const code = await page.locator('.part.editor .monaco-editor:visible .view-lines').first().innerText();
      return /main\(\)\s+\{\s+return/.test(code);
    }, 'Format document applies C++ spacing');
    await page.keyboard.press('Control+s');
    await waitFor(() => /main\(\)\s+\{\s+return/.test(fs.readFileSync(join(work, 'пример.cpp'), 'utf8')),
      'saved formatted C++ file');
    ok('Format C++ locally with Shift+Alt+F');
  }
}
async function restricted() {
  await page.getByText(/Restricted Mode|Ограниченный режим|Режим ограниченного доступа/i).first().waitFor();
  await findHome();
  checkExtensions();
  const probe = 'should-not-run.txt';
  await openFile('restricted.py', 'from pathlib import Path\nPath(__file__).with_name("' + probe + '").write_text("ran")\n');
  await page.keyboard.press('Control+F5');
  await page.getByText(/Запуск отключён в ограниченном режиме/i).first().waitFor();
  await snap('restricted');
  await delay(3500);
  assert.ok(!fs.existsSync(join(work, probe)), 'Ctrl+F5 ran code in an untrusted folder');
  assert.ok(!(await terminal().isVisible()), 'Ctrl+F5 opened a terminal in an untrusted folder');
  ok('Restricted Mode blocks Ctrl+F5 in an untrusted folder');
  await page.keyboard.press('Escape');
}
function checkLogs() {
  const logs = join(profile, 'logs');
  const all = fs.readdirSync(logs, { recursive: true });
  const read = (name) => {
    const files = all.filter((x) => basename(x) === name);
    assert.ok(files.length, name + ' missing');
    return files.map((x) => fs.readFileSync(join(logs, x), 'utf8')).join('\n');
  };
  const host = read('exthost.log');
  assert.match(host, /_doActivateExtension xynapse\.school,/i);
  assert.doesNotMatch(host, /_doActivateExtension xynapse\.xynapse-assistant,/i);
  for (const data of [read('main.log'), read('renderer.log'), host]) {
    const problems = data.split(/\r?\n/).filter((line) =>
      /\[(?:error|critical)\]|uncaught exception|unresponsive|Blocked vscode-file request/i.test(line));
    assert.deepEqual(problems.slice(0, 3).map((s) => s.slice(0, 300)), []);
  }
  assert.ok(!fs.existsSync(join(run, 'home', '.xynapse', 'config.yaml')));
  ok('No errors in native, renderer or extension host logs and no Assistant profile');
}
async function main() {
  const browser = await chromium.connectOverCDP(endpoint);
  // The launcher already points network proxies at an unused local port.
  // Also exercise the offline branch in the renderer and all its webviews.
  for (const context of browser.contexts()) await context.setOffline(true);
  page = await waitFor(
    () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('workbench.html')),
    'Xynapse Light workbench', 40000);
  page.setDefaultTimeout(timeout);
  await page.locator('.monaco-workbench').waitFor();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  ok('Offline workbench loads in a fresh test profile');
  if (mode === 'restricted') {
    await restricted();
  } else {
    await checkHome();
    if (mode !== 'empty') await openLesson();
    if (mode === 'full') await languages();
  }
  await page.locator('.part.editor .tab.active:visible').first().click();
  await page.keyboard.press('Control+Shift+w').catch((e) => {
    if (!page.isClosed()) throw e;
  });
  await waitFor(() => page.isClosed(), 'window close');
  await browser.close();
  checkLogs();
}
const guard = setTimeout(() => {
  console.error('Overall smoke timeout');
  process.exit(1);
}, 300000);
main()
  .catch(async (err) => {
    console.error(err);
    if (page) {
      await snap('failure').catch(() => {});
      const last = await output();
      if (last) fs.writeFileSync(join(run, 'terminal.txt'), last);
    }
    report.error = err.message.slice(0, 280);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(guard);
    fs.writeFileSync(join(run, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    process.exit(process.exitCode || 0);
  });
