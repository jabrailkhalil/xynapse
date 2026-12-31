'use strict';

// Exercise the exact bundled handlers with Chromium's DOM event semantics.
// simple.ps1 -Zoom covers the real application and text input with Playwright.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolve, dirname } = require('node:path');
const { chromium } = require(resolve(process.argv[3]));
const app = resolve(dirname(process.argv[2]), 'resources/app');
const source = fs.readFileSync(resolve(app, 'out/vs/workbench/workbench.desktop.main.js'), 'utf8');
const start = source.indexOf('const lightWheels = new WeakMap();');
const stop = source.indexOf("CommandsRegistry.registerCommand('xynapseLight.homeWheel'", start);
assert.ok(start !== -1 && stop > start, 'The Light wheel handler is missing');

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    const results = await page.evaluate(handler => {
      const main = new EventTarget();
      const second = new EventTarget();
      let attach, time = 0, level = 0;
      const cleanups = [], calls = [], events = [];
      const services = {
        performance: { now: () => time },
        getZoomLevel: () => level,
        mainWindow: main,
        DisposableStore: class { add(dispose) { cleanups.push(dispose); } },
        toDisposable: fn => fn,
        onDidRegisterWindow: subscribe => { attach = subscribe; },
        onUnexpectedError: error => { throw error; },
      };
      const install = Function(...Object.keys(services), handler + '\nreturn installLightWheel')(...Object.values(services));
      install({
        _register: value => value,
        commandService: { executeCommand: async name => calls.push(name) },
      });
      attach({ window: second, disposables: new services.DisposableStore() });
      function wheel(deltaY, expected = '', { target = main, ignore = false, ...keys } = {}) {
        const event = new WheelEvent('wheel', { ctrlKey: true, deltaY, cancelable: true, ...keys });
        target.dispatchEvent(event);
        events.push({
          expected: expected ? ['workbench.action.' + expected] : [],
          commands: calls.splice(0),
          cancelled: event.defaultPrevented, shouldCancel: !ignore,
        });
        time += 15;
      }
      wheel(0, '', { ignore: true });
      for (const flags of [{ ctrlKey: false }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
        wheel(-100, '', { ...flags, ignore: true });
      }
      for (let n = 0; n < 4; n++) wheel(-10);
      wheel(-5, 'zoomIn');
      wheel(5);
      wheel(10);
      time += 300;
      wheel(40);
      wheel(-15);
      wheel(30);
      wheel(25, '', { target: second });
      wheel(20, 'zoomOut');
      wheel(-2, 'zoomIn', { deltaMode: 1 });
      wheel(1, 'zoomOut', { deltaMode: 2 });
      level = 4;
      wheel(-120);
      wheel(120, 'zoomOut');
      level = -3;
      wheel(120);
      wheel(-120, 'zoomIn');
      for (const dispose of cleanups) dispose();
      wheel(-120, '', { ignore: true });
      wheel(-120, '', { target: second, ignore: true });
      return events;
    }, source.slice(start, stop));
    for (const [index, result] of results.entries()) {
      assert.deepEqual(result.commands, result.expected, 'Command for wheel event ' + index);
      assert.equal(result.cancelled, result.shouldCancel, 'Default action for wheel event ' + index);
    }
    console.log('Verified', results.length, 'wheel events in Chromium');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
