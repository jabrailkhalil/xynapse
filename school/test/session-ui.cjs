'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

// A fresh profile with an empty Python editor, provided by simple.ps1 -Session.
module.exports = async function testSession({
  page, control, runArrow, editor, terminal, expectOutput, output, waitFor,
  capture, pass, delay, typeProgram, saved, activeTab, focusCode,
}) {
  async function choose(label, screenshot) {
    await waitFor(async () => (await control('run').getAttribute('aria-disabled')) !== 'true',
      'enabled run actions', 3500);
    await runArrow().click({ timeout: 4200 });
    const menu = page.locator('.monaco-menu:visible').filter({ hasText: 'Запустить' }).first();
    const item = menu.locator('.action-item').filter({ hasText: label }).first();
    await item.waitFor({ timeout: 3500 });
    await delay(260);
    if (screenshot) await capture(screenshot);
    await item.click({ timeout: 3500 });
    await menu.waitFor({ state: 'hidden', timeout: 3200 });
  }

  async function submit(text) {
    await terminal().click();
    await page.keyboard.type(text, { delay: 16 });
    await page.keyboard.press('Enter');
  }

  async function closeSession(key) {
    await terminal().click();
    await page.keyboard.press(key);
    await terminal().waitFor({ state: 'hidden', timeout: 5500 });
    await control('stop').waitFor({ state: 'hidden', timeout: 4200 });
  }

  const source = 'base = 2\nn = int(input("Число? "))\nresult = base + n\nprint("Ответ", result)';
  await typeProgram(source);
  await choose('Запустить по шагам', 'session-menu');
  await expectOutput('Строка 1', 8500);
  const file = await saved('py', source);
  const original = fs.readFileSync(file);
  assert.ok(!(await output()).includes('Число?'));
  pass('Debug saves the draft and pauses before line one without any setup');

  await terminal().click();
  await page.keyboard.press('F6');
  await expectOutput('Строка 2', 4500);
  assert.ok(!(await output()).includes('base = 2'));
  await page.keyboard.press('F7');
  await expectOutput('base = 2', 4500);
  await capture('session-step');
  pass('F6 advances one line and F7 reveals the current value on request');

  await terminal().click();
  await page.keyboard.press('Enter');
  await expectOutput('Число?', 4500);
  await submit('5');
  await expectOutput('Строка 3', 4500);
  await expectOutput('n = 5', 4500);
  await choose('Продолжить до конца', 'session-continue');
  await expectOutput('Ответ 7', 5000);
  await expectOutput('Программа выполнена.', 4500);
  assert.ok(!(await output()).includes('Строка 4'));
  await capture('session-finished');
  await closeSession('Enter');
  pass('Enter reaches input(), typed input reaches Python and Continue runs to the end');

  await choose('Консоль Python');
  await expectOutput('>>>', 6500);
  await submit('x=40');
  await expectOutput('x=40', 3500);
  await delay(180);
  await submit('x+2');
  await expectOutput('42', 4500);
  await capture('session-repl');
  pass('Interactive Python retains a variable across separate commands');

  await choose('Перезапустить консоль');
  await waitFor(async () => {
    const text = await output();
    return text.includes('>>>') && !text.includes('x=40');
  }, 'a new empty console', 6500);
  await submit('x');
  await expectOutput('NameError', 4500);
  await submit('7*9');
  await expectOutput('63', 4500);
  await closeSession('Shift+F5');
  pass('Restart clears console state, an error leaves it usable and Shift+F5 stops it');

  await focusCode();
  await page.keyboard.press('F6');
  await expectOutput('Строка 1', 6500);
  await closeSession('Control+c');
  await editor().locator('.view-lines').waitFor({ timeout: 3500 });
  assert.deepEqual(fs.readFileSync(file), original);
  assert.equal(await activeTab().and(page.locator('.dirty')).count(), 0);
  pass('Ctrl+C stops a fresh debug session and leaves the saved Python file unchanged');
};
