'use strict';

const assert = require('node:assert/strict');
const { join, basename } = require('node:path');
const fs = require('node:fs');

module.exports = async function features({ page, runArrow, editor, waitFor, capture, pass, delay,
  typeProgram, saved, profile, picker, finishRun, language, code, updateSettings, projects }) {
  const settingFile = join(profile, 'User', 'settings.json');
  const menu = async text => {
    await runArrow().click();
    const item = page.locator('.monaco-menu:visible .action-item').filter({ hasText: text }).first();
    await item.waitFor({ timeout: 3500 });
    await delay(380);
    return item;
  };
  const panel = page.locator('.quick-input-widget:visible');
  const row = name => panel.locator('.monaco-list-row:visible').filter({ hasText: name }).first();
  const hasInlineError = () => editor().locator('.view-line span').evaluateAll(elements =>
    elements.some(el => getComputedStyle(el, '::after').content.includes('двоеточие')));
  await typeProgram('if True\n    print("Ошибка")');
  await waitFor(hasInlineError, 'inline Russian Python error', 8000);
  await capture('python-error');
  await page.locator('.part.activitybar .action-item:visible').last().click({ timeout: 3700 });
  const quick = page.locator('.monaco-menu:visible .action-item').filter({ hasText: 'Настройки Light' }).first();
  await quick.waitFor({ timeout: 3700 });
  await delay(350);
  await quick.click();
  await row('Цветные отступы').waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  pass('Lower-left gear opens school settings without a language menu');
  await (await menu('Настройки Light')).click();
  await row('Цветные отступы').waitFor();
  await capture('settings');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.ok(!fs.existsSync(settingFile), 'Escape must not change settings');
  await page.keyboard.press('Control+Alt+Comma');
  await row('Показывать ошибку').waitFor({ timeout: 4200 });
  await row('Показывать ошибку').locator('.monaco-checkbox').first().click();
  await row('Библиотеки Python из PyPI').locator('.monaco-checkbox').first().click();
  await panel.locator('.monaco-button:visible').first().click({ timeout: 3000 });
  await panel.waitFor({ state: 'hidden', timeout: 4000 });
  await waitFor(() => fs.existsSync(settingFile) &&
    /"xynapseLight.inlineErrors"\s*:\s*false/.test(fs.readFileSync(settingFile, 'utf8')), 'persisted toggle');
  await waitFor(async () => !(await hasInlineError()), 'clear inline decoration');
  pass('Python syntax error, settings menu, cancel, shortcut, live toggle and persistence');

  await (await menu('Установить библиотеку')).click();
  await row('Из файла .whl').waitFor({ timeout: 4200 });
  assert.equal(await row('Из PyPI').count(), 0);
  await page.keyboard.press('Escape');
  pass('Offline preference removes the online catalogue and leaves wheel installation');
  await typeProgram('intinput');
  await delay(380);
  const suggestions = editor().locator('.suggest-widget.visible');
  assert.equal(await suggestions.count(), 0);
  await page.keyboard.press('Control+Space');
  await page.locator('.suggest-widget.visible .monaco-list-row').filter({ hasText: 'intinput' }).first().waitFor({ timeout: 4500 });
  await page.keyboard.press('Enter');
  await waitFor(async () => (await code()).includes('int(input('), 'manual snippet');
  await page.keyboard.press('Escape');
  await typeProgram('print(42)');
  await page.keyboard.press('Control+s');
  await saved('py', /print\(42\)/);
  pass('No automatic popups, Python template via Ctrl+Space');

  await language('kumir');
  await typeProgram('алг Проба\nнач\n    вывод 8 +\nкон');
  await editor().locator('.squiggly-error').first().waitFor({ timeout: 5500 });
  pass('Kumir syntax error is marked in the editor before running a program');
  await typeProgram('алг Квадраты\nнач\n    цел к\n    нц для к от 1 до 3\n        вывод к * к, нс\n    кц\nкон');
  await waitFor(() => editor().locator('.view-line span').evaluateAll(spans =>
    new Set(spans.filter(s => s.innerText.trim()).map(s => getComputedStyle(s).color)).size >= 3), 'colored Kumir tokens');
  await menu('Открыть в КуМир 2');
  await capture('kumir-tools');
  await page.keyboard.press('Escape');
  await (await menu('Проверить в КуМир 2')).click();
  await waitFor(() => page.evaluate(() => document.body.innerText.includes('Программа компилируется без ошибок')),
    'native KuMir compiler accepted the draft', 15000);
  const original = await saved('kum', /Квадраты/);
  assert.equal(fs.readFileSync(original).subarray(0, 3).toString('hex'), 'efbbbf');
  await typeProgram('алг Проверка\nнач\nцел число\nчисло = 2\nкон');
  await page.keyboard.press('Control+Alt+F8');
  await waitFor(async () => editor().locator('.squiggly-error').count(), 'native error', 10500);
  await waitFor(() => page.evaluate(() => document.body.innerText.includes('КуМир 2 · Строка 4')),
    'native line number and message', 10000);
  await capture('native-error');
  await typeProgram('алг Таблица\nнач\n    целтаб числа[1:2, 1:2]\n    числа[2, 1] := 9\n    вывод "Ответ ", числа[2, 1], нс\nкон');
  await finishRun('kumir-school', 'Ответ 9', 14000);
  assert.equal(basename(await saved('kum', /алг Таблица/)), 'main.kum');
  assert.equal(fs.readFileSync(original).subarray(0, 3).toString('hex'), 'efbbbf');
  pass('Original KuMir 2 verifies a good program, highlights an error and executes a two-dimensional array');
  await language('javascript');
  const source = join(projects, 'У учителя', 'данные.cjs');
  const destination = join(projects, 'данные.cjs');
  fs.mkdirSync(join(projects, 'У учителя'), { recursive: true });
  fs.writeFileSync(source, 'module.exports = { result: 27 };', { flag: 'wx' });
  updateSettings({ 'files.simpleDialog.enable': true, 'editor.fontSize': 17 });
  await waitFor(() => editor().locator('.view-lines').evaluate(el => parseInt(getComputedStyle(el).fontSize) === 17),
    'simplified file dialog', 6500);
  await typeProgram('const lib = require("./данные.cjs");\nconsole.log("Результат", lib.result);');
  await (await menu('Подключить библиотеку из файла')).click();
  await picker().waitFor({ timeout: 5000 });
  await waitFor(async () => /^[a-z]:[\\/]/i.test(await picker().inputValue()), 'local module picker', 4800);
  await picker().press('Control+a');
  await page.keyboard.insertText(source);
  await delay(500);
  await picker().press('Enter');
  const dialog = page.locator('.monaco-dialog-box:visible');
  await dialog.waitFor({ timeout: 4200 });
  await capture('library-copy');
  assert.ok(!fs.existsSync(destination));
  await dialog.locator('.monaco-button').filter({ hasText: 'Добавить' }).first().click({ timeout: 3500 });
  // On Windows a copy can be visible in the directory while its handle is
  // still locked. Check the UI's completion signal before comparing bytes.
  await waitFor(() => page.evaluate(() => document.body.innerText.includes('Файл добавлен. Вставьте в программу')),
    'local library copied and available to run', 5500);
  assert.deepEqual(fs.readFileSync(destination), fs.readFileSync(source));
  await finishRun('library-js', 'Результат 27', 12000);
  pass('User-selected local JavaScript module copied after confirmation and imported beside main.js');
};
