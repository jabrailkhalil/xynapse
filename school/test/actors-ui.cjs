'use strict';

const assert = require('node:assert/strict');
const { join } = require('node:path');
const fs = require('node:fs');
const { parseField } = require('../extension/kumir_field');

module.exports = async function actorsUI({ page, editor, control, waitFor, capture, pass, delay, projects,
  code, typeProgram, picker, updateSettings, saved, language, terminal, expectOutput }) {
  const actorSelect = () => page.locator('.editor-actions select.monaco-select-box[aria-label="Исполнитель"]:visible').first();
  await page.setViewportSize({ width: 1366, height: 800 });
  assert.equal(await actorSelect().count(), 0);
  updateSettings({ 'files.simpleDialog.enable': true, 'editor.fontSize': 17 });
  await language('kumir');
  await actorSelect().waitFor({ timeout: 5000 });
  await actorSelect().click();
  const options = page.locator('.monaco-select-box-dropdown-container:visible .monaco-list-row');
  await options.filter({ hasText: 'Робот' }).first().waitFor({ timeout: 3600 });
  await delay(230);
  assert.equal(await options.count(), 5);
  assert.equal(await options.filter({ hasText: 'Все исполнители' }).count(), 1);
  await capture('actor-list');
  await options.filter({ hasText: 'Робот' }).first().click();
  await waitFor(async () => (await code()).startsWith('использовать Робот'), 'actor declaration applied', 6000);
  async function getPanel() {
    return waitFor(async () => {
      for (const f of page.frames()) {
        if (f.url().startsWith('vscode-webview:') && await f.locator('#board').isVisible().catch(() => false)) return f;
      }
    }, 'Kumir actor panel', 8800);
  }
  let frame = await getPanel();
  const part = id => frame.locator('#' + id);
  await waitFor(async () => await part('actor').inputValue() === 'robot', 'initial robot');
  await capture('field-initial');
  pass('Kumir-only selector opens the Robot panel and adds its declaration');
  await part('size').click();
  await part('width').fill('7');
  await part('height').fill('4');
  await part('apply').click();
  await waitFor(async () => /7\s*×\s*4/.test(await part('size').innerText()), 'field resize');
  await part('undo').click();
  await waitFor(async () => /10\s*×\s*8/.test(await part('size').innerText()), 'undo field resize');
  await part('redo').click();
  await waitFor(async () => /7\s*×\s*4/.test(await part('size').innerText()), 'redo field resize');
  await part('paint').click();
  await part('board').click();
  await capture('field-paint');
  await part('undo').click();
  pass('Resize, undo, redo and click a cell in the field editor');
  const source = 'использовать Робот\nалг Дорога\nнач\n    нц пока справа свободно\n        вправо\n        закрасить\n    кц\n    вывод "Конец пути", нс\nкон';
  await typeProgram(source);
  await control('save').click();
  await saved('kum', source);
  frame = await getPanel();
  await waitFor(async () => /7\s*×\s*4/.test(await part('size').innerText()), 'field retained during first save');
  await part('run').click();
  await expectOutput('Конец пути', 12000);
  await expectOutput('Программа выполнена.');
  await part('step').waitFor({ timeout: 4200 });
  await capture('field-result');
  const total = Number(await part('step').getAttribute('max'));
  assert.ok(total > 0);
  await part('prev').click();
  await waitFor(async () => Number(await part('step').inputValue()) === total - 1, 'step back');
  await part('next').click();
  await part('reset').click();
  await part('step').waitFor({ state: 'hidden' });
  pass('Run inside the panel saves and executes the Robot program with playback and reset');

  const choose = async file => {
    const input = picker();
    await input.waitFor({ timeout: 5600 });
    await waitFor(async () => /^[a-z]:[\\/]/i.test(await input.inputValue()), 'local field dialog', 5300);
    await input.press('Control+a');
    await page.keyboard.insertText(file);
    await delay(530);
    await input.press('Enter');
    await input.waitFor({ state: 'hidden', timeout: 5400 });
  };
  const created = join(projects, 'Моё поле.fil');
  await part('saveAs').click();
  await choose(created);
  await waitFor(async () => (await part('name').textContent()) === 'Моё поле.fil' && fs.existsSync(created),
    'saved field acknowledged by editor', 5000);
  const original = parseField(fs.readFileSync(created));
  assert.equal(original.width, 7);
  assert.equal(original.height, 4);
  const imported = join(projects, 'Граница.fil');
  fs.writeFileSync(imported, '5 3\n1 1\n3 1 1 0 0 0 А $ 1\n', { flag: 'wx' });
  await part('open').click();
  await choose(imported);
  await waitFor(async () => /5\s*×\s*3/.test(await part('size').innerText()), 'imported field dimensions');
  await part('remote').click();
  await part('right').click();
  await part('fill').click();
  await part('right').click();
  await waitFor(async () => /x 2\s+y 1/.test(await part('position').innerText()), 'manual robot blocked by a wall');
  await capture('field-remote');
  await part('reset').click();
  await waitFor(async () => /x 1\s+y 1/.test(await part('position').innerText()), 'remote reset');
  await part('remote').click();
  assert.equal(fs.readFileSync(imported, 'utf8'), '5 3\n1 1\n3 1 1 0 0 0 А $ 1\n');
  pass('Manual Robot controls respect walls, reset and leave the imported field unchanged');
  await part('run').click();
  await part('step').waitFor({ timeout: 9000 });
  assert.equal(Number(await part('step').getAttribute('max')), 2);
  await capture('field-import');
  assert.deepEqual(parseField(fs.readFileSync(created)), original);
  pass('Save As and load a room with a wall on the adjacent cell, stopping after one move and one paint');
  await part('reset').click();
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden', timeout: 4500 });
  const example = join(projects, 'Лестница.fil');
  fs.writeFileSync(example, '11 7\n1 5\n1 5 4 0 0 0 А $' +
    '\n2 5 6 0 0 0\n3 4 4 0 0 0\n4 4 6 0 0 0\n5 3 4 0 0 0\n6 3 6 0 0 0\n7 2 4 0 0 0\n8 2 6 0 0 0\n9 1 4 0 0 0 Б $ 1\n', { flag: 'wx' });
  await part('open').click();
  await choose(example);
  await waitFor(async () => /11\s*×\s*7/.test(await part('size').innerText()), 'staircase field');
  await typeProgram('использовать Робот\nалг Лестница\nнач\n    нц 4 раз\n        вправо\n        закрасить\n        вверх\n        вправо\n        закрасить\n    кц\nкон');
  await control('run').click();
  await part('step').waitFor({ timeout: 9000 });
  await expectOutput('Программа выполнена.');
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden', timeout: 4500 });
  await waitFor(async () => /x 9\s+y 1/.test(await part('position').innerText()), 'robot arrived at letter Б');
  assert.equal(Number(await part('step').getAttribute('max')), 20);
  await editor().locator('.view-lines').click();
  await delay(450);
  await capture('robot-staircase');
  pass('A complete 20-command trace reaches the goal of a staircase puzzle');
  await part('reset').click();
  for (const [id, title, command] of [
    ['turtle', 'Черепаха', 'опустить хвост\n    нц 4 раз\n        вперед(10)\n        вправо(90)\n    кц'],
    ['draftsman', 'Чертежник', 'опустить перо\n    сместиться на вектор(3, 4)\n    сместиться в точку(5, 0)']
  ]) {
    const before = (await code()).split('\n').slice(1);
    await part('actor').selectOption(id);
    await waitFor(async () => (await code()).includes('использовать ' + title), 'switch to ' + title);
    assert.deepEqual((await code()).split('\n').slice(1), before);
    const plot = 'использовать ' + title + '\nалг Рисунок\nнач\n    ' + command + '\nкон';
    await typeProgram(plot);
    await control('run').click();
    await part('step').waitFor({ timeout: 8000 });
    await expectOutput('Программа выполнена.');
    assert.ok(Number(await part('step').getAttribute('max')) >= 2);
    await capture('actor-' + id);
    await part('reset').click();
    pass('The ' + id + ' selector preserves code and draws a trace');
  }
  await terminal().click();
  await page.keyboard.press('Enter');
  await terminal().waitFor({ state: 'hidden', timeout: 4500 });
  await page.setViewportSize({ width: 900, height: 600 });
  await delay(520);
  await capture('actors-compact');
  await page.setViewportSize({ width: 640, height: 480 });
  await delay(500);
  await capture('actors-small');
  await page.setViewportSize({ width: 1366, height: 800 });
  await editor().locator('.view-lines').click();
  await language('python', false);
  await waitFor(async () => await actorSelect().count() === 0, 'Python toolbar restored');
  pass('Switching away from Kumir removes actor tools');
};
