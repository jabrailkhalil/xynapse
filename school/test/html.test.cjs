'use strict';

// XY_TEST_PLAYWRIGHT points to an existing local module. XY_TEST_CHROMIUM
// optionally selects an installed headless executable. No browser is downloaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runFile } = require('../extension/runner');

function lesson(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'xynapse-html-'));
  t.after(() => {
    assert.equal(path.dirname(dir), parent);
    assert.match(path.basename(dir), /^xynapse-html-[a-zA-Z0-9]{6}$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const put = (name, source) => {
    const fsPath = path.join(dir, name);
    fs.writeFileSync(fsPath, source, 'utf8');
    return { scheme: 'file', authority: '', fsPath };
  };
  const css = put('мой стиль.css', 'h1 { color: #123456 }');
  put('пример.js', 'document.querySelector("button").onclick = () => document.querySelector("output").textContent = "Сумма " + (2 + 3)');
  const html = put('Школа №7 #1 & 100%.HTML', '<!doctype html><meta charset="utf-8">' +
    '<link rel="stylesheet" href="мой стиль.css"><h1>Привет, 7А!</h1>' +
    '<button>Сложить</button><output></output><script src="пример.js"></script>');
  const opened = [];
  const vscode = {
    workspace: { isTrusted: true },
    env: { appRoot: dir, async openExternal(uri) { opened.push(uri); return true; } },
  };
  return { html, css, opened, vscode, run: uri => runFile(vscode, uri, {}) };
}

test('HTML Run forwards only the trusted local URI and reports a missing browser', async t => {
  const { html, css, opened, vscode, run } = lesson(t);
  vscode.workspace.isTrusted = false;
  await assert.rejects(run(html), /ограниченном/);
  vscode.workspace.isTrusted = true;
  await assert.rejects(run({ ...html, authority: 'server' }), /компьютере/);
  await assert.rejects(run({ ...html, scheme: 'https' }), /компьютере/);
  await assert.rejects(run(css), /Выберите файл/);
  assert.deepEqual(opened, []);
  assert.equal(await run(html), true);
  assert.deepEqual(opened, [html]);
  vscode.env.openExternal = async () => false;
  await assert.rejects(run(html), /браузер по умолчанию/);
});

test('offline Chromium renders the forwarded HTML, local CSS and JS after a refresh',
  { skip: !process.env.XY_TEST_PLAYWRIGHT }, async t => {
    const { html, css, opened, run } = lesson(t);
    await run(html);
    const { chromium } = require(process.env.XY_TEST_PLAYWRIGHT);
    const browser = await chromium.launch({ headless: true, executablePath: process.env.XY_TEST_CHROMIUM });
    try {
      const page = await browser.newPage({ offline: true });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(pathToFileURL(opened[0].fsPath).href);
      const title = page.locator('h1');
      assert.equal(await title.innerText(), 'Привет, 7А!');
      const color = () => title.evaluate(el => getComputedStyle(el).color);
      assert.equal(await color(), 'rgb(18, 52, 86)');
      await page.getByRole('button', { name: 'Сложить' }).click();
      assert.equal(await page.locator('output').innerText(), 'Сумма 5');
      fs.writeFileSync(css.fsPath, 'h1 { color: darkgreen }');
      await page.reload();
      assert.equal(await color(), 'rgb(0, 100, 0)');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
