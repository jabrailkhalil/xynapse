// Called by test-desktop.ps1 with a private Electron session and disposable profile.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, dirname, resolve } = require('node:path');
const [pw, run, endpoint, profile, exe, version, assistant, scenario, distribution, workspaceMode, graphics] =
  process.argv.slice(2);
const { chromium } = require(pw);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = 18000;
const report = {
  version,
  assistant,
  scenario,
  distribution,
  workspaceMode,
  graphics,
  screenshots: [],
  passed: [],
  themes: [],
};
let page, chat;
function ok(label) {
  report.passed.push(label);
  console.log('OK', label);
}
async function waitFor(action, label, ms = timeout) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await action();
    if (value) return value;
    await delay(120);
  }
  throw Error('Timed out waiting for ' + label);
}
async function snap(name) {
  const clip =
    name === 'terminal' || name === 'failure'
      ? undefined
      : await (await chat.frameElement()).boundingBox();
  await page.screenshot({
    path: join(run, name + '.png'),
    clip: clip || undefined,
    scale: 'css',
    timeout: 5000,
  });
  report.screenshots.push(name + '.png');
}
function verifyBuiltin() {
  const cache = join(profile, 'CachedProfilesData', '__default__profile__');
  const read = (kind) =>
    JSON.parse(fs.readFileSync(join(cache, 'extensions.' + kind + '.cache'), 'utf8')).result;
  const builtins = read('builtin').filter(
    (e) => e.identifier.id === 'xynapse.xynapse-assistant'
  );
  assert.equal(builtins.length, 1);
  const [entry] = builtins;
  assert.ok(entry.isBuiltin && entry.isValid);
  assert.equal(entry.location.scheme, 'file');
  assert.equal(
    resolve(entry.location.path.slice(1)).toLowerCase(),
    join(dirname(exe), 'resources', 'app', 'extensions', 'xynapse-assistant').toLowerCase()
  );
  assert.equal(entry.manifest.version, assistant);
  assert.equal(read('user').length, 0);
  ok('Only the bundled Assistant resolves in a fresh profile');
}
async function testEditor() {
  await page
    .locator('.explorer-folders-view')
    .getByText('hello.txt', { exact: true })
    .first()
    .dblclick();
  const code = page.locator('.part.editor .monaco-editor').first();
  await code.waitFor();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Edited in Xynapse');
  await page.keyboard.press('Control+s');
  await waitFor(
    () =>
      fs.readFileSync(join(run, 'work', 'hello.txt'), 'utf8').trim() === 'Edited in Xynapse',
    'saved editor changes'
  );
  ok('Open, edit, save and read a workspace file');
  await page.keyboard.press('Control+Backquote');
  await page.locator('.xterm').first().waitFor();
  await delay(1100);
  await page.keyboard.type('echo desktop-terminal', { delay: 10 });
  await page.keyboard.press('Shift+Period');
  await page.keyboard.type('smoke.txt', { delay: 10 });
  await page.keyboard.press('Enter');
  const file = join(run, 'work', 'smoke.txt');
  await waitFor(
    () => fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim() === 'desktop-terminal',
    'terminal output'
  );
  ok('Run a local command through the integrated terminal');
  await snap('terminal');
  await page.keyboard.press('Control+Backquote');
}
async function pickTheme(name, expected) {
  await page.locator('.part.editor .monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Control+t');
  const picker = page.locator('.quick-input-widget:visible');
  await picker.waitFor();
  await page.keyboard.insertText(name);
  await delay(300);
  await picker.getByText(name, { exact: true }).first().waitFor();
  await page.keyboard.press('Enter');
  await picker.waitFor({ state: 'hidden' });
  await waitFor(
    () => chat.evaluate((cls) => document.body.classList.contains(cls), expected),
    'active ' + expected
  );
  await delay(350);
  report.themes.push(
    await chat.evaluate(() => ({
      name: document.body.className,
      width: innerWidth,
      height: innerHeight,
    }))
  );
  await checkFit(chat, '.xy-home');
  await snap(expected);
  ok('Theme ' + name + ' applied to the Assistant');
}
async function demo() {
  const buttons = (name) => chat.getByRole('button', { name });
  await buttons(/Как работает BVC/)
    .first()
    .click();
  const dialog = chat.getByRole('dialog', { name: 'Демонстрация BVC' });
  const click = (name) => dialog.getByRole('button', { name }).click();
  const marker = dialog.locator('.xy-saving-head b');
  assert.equal(await marker.innerText(), '5');
  await click('По шагам');
  for (let n = 1; n <= 5; n++) {
    await click('Следующий шаг');
    assert.equal(await dialog.getByLabel('Шаг сравнения').inputValue(), String(n));
  }
  const picked = dialog.locator('.xy-score[data-leader=true] .xy-letter');
  assert.equal(await picked.innerText(), 'B');
  await checkFit(chat, 'dialog[open] .arch-scroll');
  await snap('demo');
  await click('Проверить все 12');
  await dialog.getByText(/Все ответы проверены/).waitFor();
  assert.equal(await picked.innerText(), 'B');
  await click('Все 16 задач');
  assert.equal(await marker.innerText(), '76');
  assert.equal(await dialog.locator('.xy-rows button').count(), 16);
  await dialog.getByLabel('Модель в тесте').selectOption('0');
  assert.equal(await marker.innerText(), '93');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  ok('Replay five votes, verify all twelve, switch judge across 16 offline tasks');
}
async function checkFit(frame, selector) {
  const size = await frame.locator(selector).evaluate((el) => ({
    viewport: innerWidth,
    width: el.getBoundingClientRect().width,
    extra: el.scrollWidth - el.clientWidth,
  }));
  assert.ok(
    size.width > 0 && size.width <= size.viewport + 1 && size.extra <= 1,
    selector + ' extends outside the panel ' + JSON.stringify(size)
  );
}
async function planner() {
  const shortcut = chat.getByRole('button', { name: /Спланировать задачу/ }).first();
  const dialog = chat.getByRole('dialog', { name: 'Планирование архитектуры' });
  const button = (name) => dialog.getByRole('button', { name });
  await shortcut.click();
  const brief = dialog.getByLabel('Задача для планирования');
  await brief.fill('Build an offline plan');
  await button('Составить вручную').waitFor();
  await brief.fill('');
  await button('Пример без запросов').click();
  assert.ok(await button('Сравнить в BVC').isDisabled());
  await dialog.locator('.xy-links path').first().waitFor({ state: 'attached' });
  assert.equal(await dialog.locator('.xy-links path').count(), 4);
  await checkFit(chat, '.arch-modal[open]');
  await checkFit(chat, '.arch-modal[open] .arch-scroll');
  assert.ok(await button('Проверить план').isDisabled());
  await button('Проверки').click();
  assert.equal(await dialog.locator('.xy-node-test').count(), 4);
  await dialog
    .locator('.arch-lanes')
    .evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await snap('plan');
  ok('Offline dependency map, four dependency edges and four acceptance checks');
  await button('Перейти к вариантам').click();
  await dialog.getByRole('radio').nth(1).check();
  await button(/^Этап 1 /).click();
  await dialog.getByLabel('Что сделать').first().fill('Check cancellation locally');
  await button('Закрыть план').click();
  await chat
    .getByRole('button', { name: /Вернуться к плану/ })
    .first()
    .click();
  await button('Проверить план').click();
  const preview = await dialog.locator('pre').textContent();
  assert.match(preview, /Check cancellation locally/);
  assert.match(preview, /Локальный шлюз/);
  assert.doesNotMatch(preview, /Адаптер внутри IDE/);
  assert.ok(await button('Вставить в чат').isDisabled());
  assert.equal(await dialog.locator('.xy-model').innerText(), 'Без модели');
  assert.match(await dialog.locator('.arch-meta b').innerText(), /Запросов · 0$/);
  await checkFit(chat, 'dialog[open] .arch-scroll');
  await snap('preview');
  ok('Edit a step, reopen the draft and preserve the selected design');
  await dialog.getByLabel('Я проверил план').check();
  await button('Вставить в чат').click();
  await dialog.waitFor({ state: 'hidden' });
  const text = await chat.locator('.ProseMirror').first().innerText();
  assert.match(text, /# План BVC/);
  const normalize = (s) => s.replace(/\n+/g, '\n').trim();
  assert.equal(normalize(text), normalize(preview));
  await snap('draft');
  ok('Only approved text moves into the unsent chat draft');
}
async function main() {
  const browser = await chromium.connectOverCDP(endpoint);
  page = await waitFor(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((x) => x.url().includes('workbench.html')),
    'Xynapse window',
    35000
  );
  page.setDefaultTimeout(timeout);
  await page.locator('.monaco-workbench').waitFor();
  chat = await waitFor(
    async () => {
      for (const f of page.frames()) {
        if (
          f.url().startsWith('vscode-webview:') &&
          (await f
            .getByRole('button', { name: /Как работает BVC/ })
            .first()
            .isVisible()
            .catch(() => false))
        )
          return f;
      }
    },
    'no-key Assistant on first launch',
    45000
  );
  await delay(600);
  await page
    .locator('.notifications-toasts.visible .notification-toast')
    .first()
    .waitFor({ state: 'hidden', timeout: 8500 })
    .catch(() => {});
  const welcome = page.locator('.gettingStartedContainer:visible').first();
  // The compact layout intentionally hides the decorative heading. The
  // launch action must stay usable both there and on a large display.
  const openAssistant = welcome.getByText('Open Xynapse Assistant', { exact: true });
  await openAssistant.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await welcome.getByText('Plan with BVC. Edit and review.', { exact: true }).waitFor();
  assert.doesNotMatch(await welcome.innerText(), /collects usage data/i);
  const panel = await (await chat.frameElement()).boundingBox();
  assert.ok(panel && panel.width >= 278, 'Assistant panel is too narrow on a fresh profile');
  report.panelWidth = panel.width;
  await delay(350);
  await page.screenshot({ path: join(run, 'workspace.png'), scale: 'css' });
  report.screenshots.push('workspace.png');
  await openAssistant.click();
  const action = workspaceMode === 'empty' ? /Открыть папку/ : /Спланировать задачу/;
  await chat.getByRole('button', { name: action }).first().waitFor();
  ok('Start page exposes the Assistant without a blocking theme picker');
  await snap('welcome');
  ok('Assistant opens without a provider or API key');
  verifyBuiltin();
  if (workspaceMode === 'empty') {
    ok('Empty window offers to open a project folder');
    await demo();
    await welcome.locator('.product-name').click();
  } else {
    await testEditor();
    await pickTheme('Light Modern', 'vscode-light');
    await pickTheme('Dark High Contrast', 'vscode-high-contrast');
    await pickTheme('Xynapse', 'vscode-dark');
    await demo();
    await planner();
    await page.locator('.part.editor .monaco-editor .view-lines').first().click();
  }
  await page.keyboard.press('Control+Shift+w').catch((e) => {
    if (!page.isClosed()) throw e;
  });
  await waitFor(() => page.isClosed(), 'normal window close');
  await browser.close();
  const logs = join(profile, 'logs');
  const hostLogs = fs
    .readdirSync(logs, { recursive: true })
    .filter((p) => p.endsWith('exthost.log'));
  const all = hostLogs.map((p) => fs.readFileSync(join(logs, p), 'utf8')).join('\n');
  assert.match(all, /_doActivateExtension xynapse\.xynapse-assistant,/);
  assert.doesNotMatch(all, /\[(?:error|critical)\]|uncaught exception/i);
  const uiLogs = fs
    .readdirSync(logs, { recursive: true })
    .filter((p) => /(?:^|[\\/])(?:main|renderer)\.log$/.test(p));
  assert.ok(uiLogs.some((p) => p.endsWith('renderer.log')));
  assert.ok(uiLogs.some((p) => p.endsWith('main.log')));
  for (const log of uiLogs) {
    const data = fs.readFileSync(join(logs, log), 'utf8');
    assert.doesNotMatch(data, /\[(?:error|critical)\]|unresponsive|Blocked vscode-file request/i);
  }
  ok('Renderer and main logs are free of errors and blocked workers');
  const config = fs.readFileSync(join(run, 'home', '.xynapse', 'config.yaml'), 'utf8');
  assert.match(config, /^models: \[\]\s*$/m);
  if (scenario === 'previous-empty-profile') {
    assert.equal(
      config.trim().replace(/\r/g, ''),
      'name: Xynapse Config\nversion: 1.0.0\nschema: v1\nmodels: []'
    );
  } else {
    assert.match(config, /- name: bvc\b/);
    assert.match(config, /- name: council\b/);
  }
  ok('Extension host activation and local profile integrity');
}
const guard = setTimeout(() => {
  console.error('Overall smoke timeout');
  process.exit(1);
}, 150000);
main()
  .catch(async (e) => {
    console.error(e);
    if (page) await snap('failure').catch(() => {});
    report.error = e.message.slice(0, 200);
    process.exitCode = 1;
  })
  .finally(() => {
    clearTimeout(guard);
    fs.writeFileSync(join(run, 'report.json'), JSON.stringify(report, null, 2));
    process.exit(process.exitCode || 0);
  });
