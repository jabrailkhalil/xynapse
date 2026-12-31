'use strict';

// Entry point for runner-host.ps1. All files and terminal input are generated fixtures.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { runFile, stop } = require('../extension/runner.js');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = process.env.XY_TEST_ROOT;
const folder = path.join(root, 'work', 'Урок & (пример) %TEMP% !');
const report = [];
function log(text) {
  report.push(text);
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(report));
}
async function until(fn, title, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = fn();
    if (value) return value;
    await wait(100);
  }
  throw new Error('Timed out waiting for ' + title);
}
function read(file) {
  const p = path.join(folder, file);
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

exports.run = async () => {
  const api = {
    commands: vscode.commands, window: vscode.window, workspace: vscode.workspace,
    ThemeIcon: vscode.ThemeIcon, TerminalLocation: vscode.TerminalLocation,
    env: { appRoot: process.env.XY_TEST_APP_ROOT || root },
  };
  const ctx = { extensionPath: path.resolve(__dirname, '../extension') };
  fs.mkdirSync(folder, { recursive: true });

  async function run(name, script) {
    const existing = new Set(vscode.window.terminals);
    const file = path.join(folder, name);
    fs.writeFileSync(file, script);
    await runFile(api, vscode.Uri.file(file), ctx);
    return until(() => vscode.window.terminals.find(t => !existing.has(t) && t.name.startsWith('Запуск')), name);
  }

  try {
    log('start');
    // A provider can request a generated URI just after its tab was closed.
    // It must not be interpreted as a path-bound dirty working copy.
    // TypeScript reconstructs a URI with a leading slash once the original
    // editor has dropped out of its buffer map. Exercise both spellings.
    const late = ['untitled:Untitled-875109', 'untitled:/Untitled-875110'].map(value => vscode.Uri.parse(value));
    const lookups = await Promise.all(late.map(uri => vscode.workspace.openTextDocument(uri)));
    await wait(1150); // exceeds the native dirty working copy tracker delay
    for (const [i, uri] of late.entries()) {
      const stray = vscode.window.tabGroups.all.flatMap(group => group.tabs)
        .some(tab => tab.input?.uri?.toString() === uri.toString());
      assert.ok(!stray && !lookups[i].isDirty, 'Late lookup created a dirty document for ' + uri);
      log('No stray tab for ' + uri);
    }
    const py = await run('Ввод ${workspaceFolder}.py', [
      'from pathlib import Path',
      'Path("ready").touch()',
      'Path("hello.txt").write_text(input("Имя? "), encoding="utf-8")',
    ].join('\n'));
    await until(() => read('ready') !== undefined, 'Python prompt');
    await wait(1500);
    py.sendText('Саша\r', false);
    await until(() => read('hello.txt') === 'Саша', 'UTF-8 input');
    await wait(550);
    assert.ok(vscode.window.terminals.includes(py));
    log('Python input and persistence');
    py.sendText('\r', false);
    await until(() => !vscode.window.terminals.includes(py), 'Enter closes result');
    log('Enter');

    const js = await run('Тест.ts', 'const value: number = 42; require("node:fs").writeFileSync("ts.txt", String(value))');
    await until(() => read('ts.txt') === '42', 'TypeScript output');
    log('TypeScript');

    const input = await run('Ввод.cjs', [
      'const readline = require("node:readline")',
      'const fs = require("node:fs")',
      'const rl = readline.createInterface({input: process.stdin, output: process.stdout})',
      'rl.question("Имя? ", answer => { fs.writeFileSync("js.txt", answer); rl.close() })',
      'fs.writeFileSync("readline", String(process.stdin.isTTY))',
    ].join('\n'));
    await until(() => read('readline') !== undefined, 'JavaScript prompt');
    await wait(850);
    input.sendText('Саша\r', false);
    await until(() => read('js.txt') === 'Саша', 'UTF-8 JavaScript input');
    log('JavaScript input');
    await wait(600);
    input.sendText('\r', false);
    await until(() => !vscode.window.terminals.includes(input), 'JavaScript result close');
    log('JavaScript Enter');

    const first = await run('Цикл.js', 'require("node:fs").writeFileSync("pid.txt", String(process.pid)); while(true){}');
    await until(() => !vscode.window.terminals.includes(js), 'old JS terminal closed');
    const pid = Number(await until(() => read('pid.txt'), 'JavaScript PID'));
    assert.ok(alive(pid));
    const sql = await run('База.sql', 'SELECT 42;');
    await until(() => !alive(pid) && !vscode.window.terminals.includes(first), 'replaced infinite JS process');
    log('Replace infinite loop');
    await wait(600);
    assert.ok(vscode.window.terminals.includes(sql));
    const second = await run('Цикл 2.py', 'import os\nfrom pathlib import Path\nPath("pid2.txt").write_text(str(os.getpid()))\nwhile True: pass');
    const pid2 = Number(await until(() => read('pid2.txt'), 'Python PID'));
    assert.ok(alive(pid2));
    assert.equal(stop(), true);
    await until(() => !alive(pid2) && !vscode.window.terminals.includes(second), 'stopped infinite Python');
    log('Stop');

    if (fs.existsSync(path.join(api.env.appRoot, 'school', 'cpp', 'bin', 'g++.exe'))) {
      const noBuild = () => !fs.readdirSync(path.join(root, 'temp')).some(n => n.startsWith('xynapse-light-'));
      const cpp = await run('Ввод и вывод.cpp', [
        '#include <fstream>', '#include <string>', '#include <iostream>',
        'int main() {',
        '  std::ofstream("cpp-ready").close();',
        '  std::string answer;',
        '  std::cout << "Имя? "; std::getline(std::cin, answer);',
        '  std::ofstream("cpp.txt") << answer;',
        '}',
      ].join('\n'));
      await until(() => read('cpp-ready') !== undefined, 'C++ prompt', 65000);
      assert.ok(!noBuild());
      await wait(600);
      cpp.sendText('Саша\r', false);
      await until(() => read('cpp.txt') === 'Саша', 'UTF-8 C++ input');
      await until(noBuild, 'C++ cleanup');
      log('C++ input and cleanup');
      const loop = await run('Цикл.cc', [
        '#include <windows.h>', '#include <fstream>',
        'int main() {',
        '  std::ofstream("pid3.txt") << GetCurrentProcessId();',
        '  while (true) Sleep(20);',
        '}',
      ].join('\n'));
      const pid3 = Number(await until(() => read('pid3.txt'), 'C++ PID', 65000));
      assert.ok(alive(pid3));
      assert.equal(stop(), true);
      await until(() => !alive(pid3) && !vscode.window.terminals.includes(loop), 'stopped infinite C++');
      await until(noBuild, 'C++ cleanup after interrupt');
      log('C++ stop and cleanup');
    }

    const bad = await run('Ошибка.py', 'raise ValueError("Школа")');
    await wait(1100);
    assert.ok(vscode.window.terminals.includes(bad));
    log('Failure persistence');
    stop();
    log('ok');
  } catch (error) {
    log(error.message);
    throw error;
  } finally {
    stop();
  }
};
