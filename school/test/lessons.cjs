'use strict';

// Exercise the actual shipped files and runner in a path with spaces and Cyrillic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join, resolve, dirname } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(resolve(process.argv[3]));
const exe = resolve(process.argv[2]);
const app = resolve(dirname(exe), 'resources/app');
const root = join(app, 'extensions/xynapse-school');
const lessons = require('./fixtures');
assert.ok(!fs.existsSync(join(root, 'lessons.js')));
assert.ok(!fs.existsSync(join(root, 'helpers.js')));
assert.ok(!fs.readdirSync(root).some(name => name.endsWith('.code-snippets')));
const python = join(app, 'school/python/python.exe');
const cpp = join(app, 'school/cpp/bin/g++.exe');
const workspace = resolve(__dirname, '../../tmp');
const expected = {
  'py-hello': 'Привет, космос!', 'py-tickets': '450 рублей', 'py-stairs': '*****',
  'js-fuel': 'Осталось литров 80', 'js-landing': 'скорость на 2', 'js-score': 'звёзд 19',
  'ts-signal': 'Виток № 7', 'ts-time': 'секундах 300', 'ts-crew': 'пилот Амир',
  'cpp-orbits': 'сутки — 16', 'cpp-capsules': 'капсул — 3', 'cpp-launch': '5 4 3 2 1 Старт!',
  'sql-planets': 'Меркурий', 'sql-moons': 'Фобос', 'sql-points': 'Орбита | 11',
  'html-postcard': 'Привет с Луны!', 'html-facts': 'Что ты знаешь о Луне?', 'html-gallery': 'Солнечная система',
};
async function main() {
  assert.deepEqual(lessons.map(l => l.id).sort(), Object.keys(expected).sort());
  fs.mkdirSync(workspace, { recursive: true });
  const dir = fs.mkdtempSync(join(workspace, 'Уроки 5Б & '));
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ offline: true });
    const network = [];
    page.on('request', request => { if (/^https?:/i.test(request.url())) network.push(request.url()); });
    for (const { id, filename, language, source } of lessons) {
      const file = join(dir, filename);
      fs.writeFileSync(file, source, { flag: 'wx' });
      if (language === 'html') {
        await page.goto(pathToFileURL(file).href);
        assert.equal(await page.locator('h1').innerText(), expected[id]);
        if (id === 'html-facts') {
          await page.locator('summary').first().click();
          assert.equal(await page.locator('details[open]').count(), 1);
        }
        for (const width of [360, 980]) {
          await page.setViewportSize({ width, height: 790 });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
      } else {
        const env = {
          SystemRoot: process.env.SystemRoot, Path: join(process.env.SystemRoot, 'System32'),
          USERPROFILE: dir, TEMP: dir, TMP: dir, XY_LIGHT_SOURCE: file, XY_LIGHT_NODE: exe, XY_LIGHT_CPP: cpp
        };
        if (language === 'cpp') env.XY_LIGHT_BUILD = fs.mkdtempSync(join(dir, 'сборка '));
        const result = spawnSync(python, ['-I', '-B', '-X', 'utf8', '-u', join(root, 'school_runner.py')],
          { cwd: root, env, windowsHide: true, input: id === 'cpp-capsules' ? '7\n' : '3\n', encoding: 'utf8', timeout: 35000 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr + result.stdout);
        assert.ok(result.stdout.includes(expected[id]), result.stdout);
        if (env.XY_LIGHT_BUILD) assert.equal(fs.existsSync(env.XY_LIGHT_BUILD), false);
      }
      console.log('ok', id);
    }
    await page.goto(pathToFileURL(join(dirname(exe), 'Guide.html')).href);
    assert.ok((await page.locator('body').innerText()).includes('Xynapse'));
    assert.deepEqual(network, []);
    console.log('ok Guide.html');
  } finally {
    await browser?.close();
    assert.equal(dirname(dir), workspace);
    fs.rmSync(dir, { force: true, recursive: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
