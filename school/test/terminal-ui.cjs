'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, basename } = require('node:path');

async function send(page, terminal, text) {
  await terminal().click();
  await page.keyboard.type(text, { delay: 16 });
  await page.keyboard.press('Enter');
}

async function choose(page, runArrow, title) {
  await runArrow().click({ timeout: 5000 });
  const menu = page.locator('.monaco-menu:visible').filter({ hasText: 'Запустить' }).first();
  const item = menu.locator('.action-item').filter({ hasText: title }).first();
  await item.waitFor({ timeout: 4500 });
  // Monaco ignores the mouse-up which opened the menu.
  await new Promise(resolve => setTimeout(resolve, 320));
  await item.click();
  await menu.waitFor({ state: 'hidden', timeout: 3500 });
}
const chooseShell = (page, runArrow) => choose(page, runArrow, 'Открыть терминал');

module.exports = async function terminalTest({
  page, runArrow, terminal, expectOutput, control, capture, pass,
  typeProgram, saved, focusCode, projects, activeTab,
}) {
  const prompt = page.locator('.part.statusbar .statusbar-item:visible').filter({ hasText: 'Терминал' }).first();
  assert.ok(!(await terminal().isVisible()));
  await prompt.click();
  await expectOutput(basename(projects) + '>', 9000);
  assert.deepEqual(fs.readdirSync(projects), []);
  await send(page, terminal, 'set XY_CHECK=classroom');
  await send(page, terminal, 'python -c "print(7*13)"');
  await expectOutput('91', 7500);
  await send(page, terminal, 'g++ --version');
  await expectOutput('clang version', 9000);
  await capture('shell');
  pass('The status bar opens a command prompt with Python and C++ in an empty project directory');

  await page.keyboard.press('Control+j');
  await terminal().waitFor({ state: 'hidden', timeout: 4000 });
  const program = 'print("Привет", input("Введите число: "))';
  await typeProgram(program);
  await page.keyboard.press('Control+F5');
  await expectOutput('Введите число:', 9500);
  await saved('py', program);
  await chooseShell(page, runArrow);
  await expectOutput('clang version', 6000);
  await send(page, terminal, 'echo restored_%XY_CHECK%');
  await expectOutput('restored_classroom', 5500);
  assert.ok(await control('stop').isVisible());
  pass('Run menu returns to the same shell while a Python program waits for input');
  await choose(page, runArrow, 'Показать результат');
  await expectOutput('Введите число:', 6000);
  await send(page, terminal, '33');
  await expectOutput('Привет 33', 6000);
  await control('stop').click();
  await control('stop').waitFor({ state: 'hidden', timeout: 6500 });
  await focusCode();
  await page.keyboard.press('Control+Backquote');
  await expectOutput('restored_classroom', 6000);
  await send(page, terminal, 'echo after_%XY_CHECK%');
  await expectOutput('after_classroom', 5500);
  pass('Stopping a program preserves the shell and Ctrl+Backquote focuses it');
  await send(page, terminal, 'exit');
  await terminal().waitFor({ state: 'hidden', timeout: 6500 });
  await focusCode();
  await page.keyboard.press('Control+Backquote');
  await expectOutput(basename(projects) + '>', 7500);
  await send(page, terminal, 'if not defined XY_CHECK set /a 123*456');
  await expectOutput('56088', 6000);
  await send(page, terminal, 'exit');
  await terminal().waitFor({ state: 'hidden', timeout: 6000 });
  assert.equal(await activeTab().and(page.locator('.dirty')).count(), 0);
  assert.equal(fs.readFileSync(join(projects, 'main.py'), 'utf8').trimEnd(), program);
  pass('Exit and a fresh shortcut open a new shell without editing the saved program');
};

module.exports.send = send;
module.exports.chooseShell = chooseShell;
