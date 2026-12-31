'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { renderActors } = require('../extension/actor-view');
const { normalizeField, emptyField } = require('../extension/kumir_field');

const extension = path.resolve(__dirname, '../extension');
const vscode = { Uri: { joinPath: path.join } };
const webview = { asWebviewUri: file => pathToFileURL(file).href, cspSource: 'file:' };

test('actor view restricts scripts to the webview nonce and local assets', () => {
  for (const nonce of [null, '', 'unsafe" attribute', 'x;']) {
    assert.throws(() => renderActors(webview, extension, vscode, nonce));
  }
  const html = renderActors(webview, extension, vscode, 'offline');
  assert.match(html, /default-src 'none'; script-src 'nonce-offline'/);
  assert.equal((html.match(/<script /g) || []).length, 1);
  assert.doesNotMatch(html, /https?:|unsafe-inline|<iframe|<textarea/);
});

test('offline actor UI edits, reviews steps, and redraws within a narrow light or dark sidebar',
  { skip: !process.env.XY_TEST_PLAYWRIGHT }, async t => {
    const parent = path.resolve(os.tmpdir());
    const dir = fs.mkdtempSync(path.join(parent, 'xy-actors-'));
    t.after(() => {
      assert.equal(path.dirname(dir), parent);
      assert.match(path.basename(dir), /^xy-actors-[A-Za-z0-9]{6}$/);
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const html = path.join(dir, 'panel.html');
    fs.writeFileSync(html, renderActors(webview, extension, vscode, 'offline'));
    const { chromium } = require(process.env.XY_TEST_PLAYWRIGHT);
    const browser = await chromium.launch({ headless: true, executablePath: process.env.XY_TEST_CHROMIUM });
    try {
      const page = await browser.newPage({ viewport: { width: 280, height: 520 }, offline: true });
      page.setDefaultTimeout(3000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
      await page.addInitScript(() => {
        window.messages = [];
        window.acquireVsCodeApi = () => ({ postMessage: m => window.messages.push(structuredClone(m)) });
      });
      await page.goto(pathToFileURL(html).href);
      const last = () => page.evaluate(() => window.messages.at(-1));
      const click = id => page.locator('#' + id).click();
      const refresh = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const send = async state => {
        await page.evaluate(value => window.dispatchEvent(new MessageEvent('message', { data: value })), {
          type: 'state', documentId: 11, actor: 'robot', field: emptyField(), name: 'Поле урока.fil', dirty: false,
          result: null, running: false, ...state,
        });
        await refresh();
      };
      const point = async (x, y) => {
        const b = await page.locator('#board').boundingBox();
        const s = Math.min((b.width - 16) / 10, (b.height - 16) / 8);
        return [b.x + b.width / 2 + (x - 5) * s, b.y + b.height / 2 + (y - 4) * s];
      };
      const at = async (...args) => page.mouse.click(...await point(...args));
      const narrow = async () => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      };
      assert.equal((await last()).type, 'ready');
      const field = normalizeField({ ...emptyField(), cells: [{ x: 2, y: 3, walls: 2 }, { x: 3, y: 3, walls: 1 }] });
      await send({ field });
      await narrow();
      await at(3.04, 3.5);
      assert.deepEqual((await last()).field.cells, []);
      await click('undo');
      assert.deepEqual((await last()).field.cells, field.cells);
      await click('redo');
      assert.deepEqual((await last()).field.cells, []);
      await click('robot');
      await at(1.5, 1.5);
      assert.equal((await last()).field.x, 1);
      await click('paint');
      await page.mouse.move(...await point(2.5, 2.5));
      await page.mouse.down();
      await page.mouse.move(...await point(4.5, 2.5), { steps: 12 });
      await page.mouse.up();
      assert.equal((await last()).field.cells.length, 3);
      await page.keyboard.press('Control+z');
      assert.deepEqual((await last()).field.cells, []);
      await page.keyboard.press('Control+y');
      await click('cell');
      await at(6.5, 4.5);
      await page.fill('#temperature', '-274');
      await click('apply');
      assert.ok(await page.isVisible('#warning'));
      await page.fill('#temperature', '-12,5');
      await page.fill('#top', 'Б');
      await page.check('#mark');
      await click('apply');
      const edited = normalizeField((await last()).field);
      assert.equal(edited.cells[3].temperature, -12.5);
      assert.equal(edited.cells[3].top, 'Б');
      assert.equal(edited.cells[3].mark, true);
      await click('size');
      await page.fill('#width', '101');
      await click('apply');
      assert.ok(await page.isVisible('#warning'));
      await page.fill('#width', '3');
      await page.fill('#height', '3');
      await click('apply');
      assert.equal(normalizeField((await last()).field).cells.length, 1);
      await click('undo');
      assert.deepEqual(normalizeField((await last()).field), edited);
      const count = () => page.evaluate(() => window.messages.length);
      const before = await count();
      const snapshot = async () => {
        await refresh();
        return page.evaluate(() => document.querySelector('#board').toDataURL());
      };
      await click('remote');
      assert.ok(await page.isVisible('#pad'));
      assert.ok(await page.isHidden('#tools'));
      const start = await snapshot();
      await page.keyboard.press('ArrowLeft');
      await click('left');
      assert.equal(await page.textContent('#manual'), 'Стена');
      await click('right');
      await click('fill');
      await click('up');
      assert.notEqual(await snapshot(), start);
      await click('reset');
      assert.equal(await snapshot(), start);
      await page.keyboard.press('Escape');
      assert.ok(await page.isHidden('#pad'));
      assert.ok(await page.isEnabled('#undo'));
      assert.equal(await count(), before);
      for (const type of ['save', 'saveAs', 'new', 'open', 'run']) {
        await click(type);
        assert.equal((await last()).type, type);
        assert.equal((await last()).documentId, 11);
      }
      await send({ documentId: 12, field: edited });
      assert.ok(await page.isDisabled('#undo'));
      await send({ field: normalizeField({ ...emptyField(), cells: [{ x: 4, y: 4, walls: 2 }] }) });
      await click('remote');
      await click('left');
      assert.equal(await page.textContent('#manual'), 'Стена');
      await click('remote');
      await send({ field, running: true });
      assert.ok(await page.isDisabled('#actor'));
      await click('run');
      assert.equal((await last()).type, 'stop');
      await send({ field, result: { actor: 'robot', field: { ...field, x: 4 }, steps: [[4, 4, false, 3], [4, 4, true, 4]] } });
      assert.ok(await page.isDisabled('#paint'));
      assert.equal(await page.textContent('#counter'), '2 / 2');
      await click('prev');
      assert.deepEqual(await last(), { type: 'line', documentId: 11, line: 3 });
      await click('play');
      await page.waitForFunction(() => document.querySelector('#step').value === '2');
      assert.deepEqual(await last(), { type: 'line', documentId: 11, line: 4 });
      await click('reset');
      assert.equal((await last()).type, 'reset');
      await page.selectOption('#actor', 'turtle');
      assert.deepEqual(await last(), { type: 'select', documentId: 11, actor: 'turtle' });
      const drawing = { actor: 'turtle', x: 0, y: 0, angle: 90,
        paths: [[0, 0, 6, 0, '#000000', 4], [6, 0, 3, 5, '#000000', 6], [3, 5, 0, 0, '#000000', 8]],
        labels: [[3, 5, 1, 'А', '#000000', 7, 2]],
      };
      for (const theme of ['vscode-dark', 'vscode-light', 'vscode-high-contrast']) {
        await page.evaluate(value => { document.body.className = value; }, theme);
        await send({ actor: 'turtle', result: drawing });
        assert.ok(await page.isHidden('#files'));
        assert.ok(await page.isVisible('#axes'));
        await narrow();
        await click('prev');
        assert.deepEqual(await last(), { type: 'line', documentId: 11, line: 7 });
        await refresh();
        assert.match(await page.textContent('#position'), /x 4\s+y 5/);
        await click('next');
        await click('axes');
        await refresh();
        const count = await page.evaluate(() => {
          const c = document.getElementById('board');
          const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          return data.filter((v, i) => i % 4 === 3 && v > 100).length;
        });
        assert.ok(count > 600);
        await click('larger');
        await click('smaller');
        await click('fit');
      }
      await send({ actor: 'draftsman', result: { ...drawing, actor: 'draftsman', paths: [], labels: [],
        error: '<img onerror=bad>', truncated: true } });
      assert.equal(await page.locator('#message img').count(), 0);
      assert.match(await page.textContent('#message'), /onerror=bad/);
      await send({ actor: 'draftsman', result: { ...drawing, actor: 'draftsman', labels: [],
        paths: Array.from({ length: 20000 }, (_, i) =>
          [i, i % 3, i + 1, (i + 1) % 3, i % 4 ? '#000000' : null, 5]) } });
      assert.equal(await page.textContent('#counter'), '20000 / 20000');
      await narrow();
      await page.setViewportSize({ width: 280, height: 320 });
      await send({ field: emptyField(100, 100) });
      await narrow();
      await click('larger');
      await click('fit');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
