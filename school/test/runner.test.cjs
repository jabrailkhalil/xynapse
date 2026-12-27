'use strict';

// node --test school/test/runner.test.cjs
// Set XY_TEST_PYTHON and XY_TEST_CPP to the packaged python.exe and g++.exe for integration tests.
// Use ELECTRON_RUN_AS_NODE=1 and Xynapse.exe instead of node to check the bundled JS runtime.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runFile, stop } = require('../extension/runner.js');

const python = process.env.XY_TEST_PYTHON;
const compiler = process.env.XY_TEST_CPP;
const extensionPath = path.resolve(__dirname, '../extension');
const runner = path.join(extensionPath, 'school_runner.py');
const args = ['-I', '-B', '-X', 'utf8', '-u', runner];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'runner-урок & (а) %TEMP% ! $-'));
  t.after(() => {
    stop();
    assert.equal(path.dirname(dir), __dirname);
    assert.ok(path.basename(dir).startsWith('runner-урок'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const put = (name, source) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, source);
    return { scheme: 'file', fsPath: file };
  };
  const exec = (uri, input = '') => {
    const build = /\.(cpp|cc|cxx)$/i.test(uri.fsPath)
      ? fs.mkdtempSync(path.join(__dirname, 'runner-сборка & ')) : undefined;
    if (build) t.after(() => {
      assert.equal(path.dirname(build), __dirname);
      assert.ok(path.basename(build).startsWith('runner-сборка'));
      fs.rmSync(build, { recursive: true, force: true });
    });
    const result = spawnSync(python, args, {
      env: {
        ...process.env, XY_LIGHT_SOURCE: uri.fsPath, XY_LIGHT_NODE: process.execPath,
        XY_LIGHT_CPP: compiler, XY_LIGHT_BUILD: build,
      },
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 65000,
    });
    assert.ifError(result.error);
    if (build) assert.equal(fs.existsSync(build), false);
    return result;
  };
  return { dir, put, exec };
}

function mockCode(appRoot = extensionPath) {
  const calls = [];
  const listeners = new Set();
  const vscode = {
    ThemeIcon: class {},
    TerminalLocation: { Panel: 1 },
    workspace: { isTrusted: true },
    commands: { executeCommand(action, key, value) {
      assert.equal(action, 'setContext');
      assert.equal(key, 'xynapseLight.running');
      vscode.running = value;
    } },
    window: {
      createTerminal(options) {
        const terminal = { options, show(flag) { this.focused = !flag; }, dispose() { this.closed = true; } };
        calls.push(terminal);
        return terminal;
      },
      onDidCloseTerminal(cb) {
        listeners.add(cb);
        return { dispose() { listeners.delete(cb); } };
      },
    },
    env: { appRoot, openExternal: uri => { calls.push(uri); return true; } },
  };
  return { calls, vscode, listeners, run: uri => runFile(vscode, uri, { extensionPath }) };
}

test('rejects untrusted, non-local, missing and unsupported files before launch', async t => {
  const { put, dir } = fixture(t);
  const { calls, vscode, run } = mockCode();
  const js = put('a.js', '');
  vscode.workspace.isTrusted = false;
  await assert.rejects(run(js), /ограниченном/);
  await assert.rejects(run(put('index.html', '')), /ограниченном/);
  await assert.rejects(run(put('test.cpp', '')), /ограниченном/);
  vscode.workspace.isTrusted = true;
  await assert.rejects(run({ ...js, scheme: 'untitled' }), /сохраните/);
  await assert.rejects(run({ ...js, authority: 'server' }), /сохраните/);
  await assert.rejects(run({ ...js, fsPath: path.join(dir, 'missing.js') }), /найти/);
  await assert.rejects(run(put('script.cmd', '')), /Выберите/);
  await assert.rejects(run(put('exercise.py', '')), /Python отсутствует/);
  await assert.rejects(run(put('test.cpp', '')), /компилятор C\+\+ отсутствует/);
  assert.deepEqual(calls, []);
});

test('one transient terminal, no shell expansion, stop scoped to this runner', async t => {
  const { put, dir } = fixture(t);
  const { calls, run, listeners, vscode } = mockCode(dir);
  const py = path.join(dir, 'school', 'python', 'python.exe');
  fs.mkdirSync(path.dirname(py), { recursive: true });
  fs.writeFileSync(py, '');
  const js = put('урок с пробелами & %TEMP% $' + '{workspaceFolder}.JS', 'console.log(42)');
  await run(js);
  const first = calls[0];
  assert.ok(first.focused);
  assert.equal(vscode.running, true);
  assert.equal(first.options.strictEnv, true);
  assert.equal(first.options.isTransient, true);
  assert.equal(first.options.shellPath, py);
  assert.deepEqual(first.options.shellArgs, args);
  assert.equal(first.options.env.XY_LIGHT_SOURCE, js.fsPath);
  assert.equal(first.options.env.NODE_OPTIONS, undefined);
  assert.equal(first.options.env.XY_LIGHT_NODE, process.execPath);
  if (python) {
    const reply = spawnSync(python, first.options.shellArgs, {
      cwd: first.options.cwd, env: first.options.env, encoding: 'utf8', windowsHide: true,
    });
    assert.equal(reply.status, 0, reply.stderr);
    assert.match(reply.stdout, /42/);
  }
  await run(js);
  assert.ok(first.closed);
  assert.equal(listeners.size, 1);
  for (const fn of listeners) fn(first);
  assert.equal(stop(), true);
  assert.ok(calls[1].closed);
  assert.equal(vscode.running, false);
  assert.equal(stop(), false);
  assert.equal(listeners.size, 0);
  await run(js);
  for (const fn of listeners) fn(calls[2]);
  assert.equal(stop(), false);
  assert.equal(listeners.size, 0);
  const html = put('страница.htm', '<h1>Привет</h1>');
  await run(html);
  assert.equal(calls[3], html);
  assert.equal(vscode.running, false);
});

test('bundled JS, modules, TypeScript, UTF-8 input and a failing script', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  for (const [file, program] of [
    ['урок.js', 'console.log(require("node:fs").readFileSync(0, "utf8"))'],
    ['урок.cjs', 'console.log(require("node:fs").readFileSync(0, "utf8"))'],
    ['урок.mjs', 'import fs from "node:fs"; console.log(fs.readFileSync(0,"utf8"))'],
    ['урок.ts', 'const value: string = "Всем привет"; console.log(value)'],
  ]) {
    const result = exec(put(file, program), 'Всем привет\n');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Всем привет/);
  }
  const bad = exec(put('ошибка.js', 'throw Error("Проверка")'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Проверка/);
  assert.match(bad.stdout, /Код завершения/);
});

test('isolated Python loads sibling modules and accepts Cyrillic input', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  put('lesson.py', 'name = "Привет"');
  const result = exec(put('моя программа.py', 'from lesson import name\nprint(name, input())\n'), 'Мир\n');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Привет Мир/);
});

test('SQLite understands quoted semicolons, triggers and a final query without semicolon', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  const uri = put('проверка.sql', [
    '\uFEFF-- Линия; с комментарием', 'CREATE TABLE names (name TEXT);',
    "CREATE TRIGGER t AFTER INSERT ON names BEGIN UPDATE names SET name = name || '!'; END;",
    "INSERT INTO names VALUES ('Я; ты');",
    'SELECT name AS Имя, NULL AS Баллы FROM names; SELECT COUNT(*) AS Итого FROM names',
  ].join('\n'));
  for (let i = 0; i < 2; i++) {
    const result = exec(uri);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Имя \| Баллы/);
    assert.match(result.stdout, /Я; ты! \| NULL/);
    assert.match(result.stdout, /Итого[\s\S]+1/);
  }
  const bad = exec(put('ошибка.sql', 'SELECT 1;\nSELECT * FROM missing;'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /строки 2.*Нет таблицы missing/);
  const attach = exec(put('attach.sql', "ATTACH 'file.db' AS test;"));
  assert.notEqual(attach.status, 0);
  assert.match(attach.stderr, /отключена/);
});

test('C++17 uses Unicode paths, finds headers, takes input and removes the executable', {
  skip: !python || !compiler,
}, t => {
  const { put, exec } = fixture(t);
  put('lesson.h', '#define HELLO "Привет, "');
  for (const suffix of ['.cc', '.cpp', '.cxx']) {
    const file = put('Решение & задача' + suffix, [
      '#include "lesson.h"',
      '#include <iostream>',
      '#include <string>',
      '#include <optional>',
      'int main() {',
      '  std::string name;',
      '  std::getline(std::cin, name);',
      '  std::optional<std::string> value(name);',
      '  std::cout << HELLO << *value << std::endl;',
      '}',
    ].join('\n'));
    const result = exec(file, 'Мир\n');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Привет, Мир/);
  }
  const bad = exec(put('ошибка.cpp', 'int main(){ return }'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /Ошибка компиляции/);
});

test('Python errors retain the student traceback and add a single hint', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  const cases = [
    ['print(unknown_name)', /NameError: .*unknown_name/, /написание имени/],
    ['print(1 / 0)', /ZeroDivisionError: division by zero/, /Делить на ноль/],
    ['print(1 + "a")', /TypeError: unsupported operand/, /типы данных/],
    ['print([1][3])', /IndexError: list index out of range/, /Индекс вышел/],
    ['int("привет")', /ValueError: invalid literal/, /Проверьте данные/],
    ['import missing_lesson_module', /ModuleNotFoundError: .*missing_lesson_module/, /найти модуль/],
    ['if True print(42)', /SyntaxError: invalid syntax/, /скобки, кавычки/],
  ];
  for (const [source, original, hint] of cases) {
    const result = exec(put('Задача.py', '# урок\n' + source));
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /Код завершения — 1/);
    assert.match(result.stderr, /Задача\.py", line 2/);
    assert.match(result.stderr, original);
    assert.match(result.stderr, hint);
    assert.equal(result.stderr.split('Подсказка.').length, 2);
    assert.doesNotMatch(result.stderr, /<string>|<frozen runpy>|runpy\.py|excepthook/);
  }

  put('lesson.py', 'def calculate():\n    return 3 / 0\n');
  const nested = exec(put('Вложенный.py', 'from lesson import calculate\ndef start():\n    calculate()\nstart()\n'));
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /Вложенный\.py", line 4, in <module>/);
  assert.match(nested.stderr, /Вложенный\.py", line 3, in start/);
  assert.match(nested.stderr, /lesson\.py", line 2, in calculate/);
  assert.doesNotMatch(nested.stderr, /<string>|<frozen runpy>|runpy\.py/);
  const custom = exec(put('Другой.py', 'raise RuntimeError("Проверка")'));
  assert.equal(custom.status, 1);
  assert.match(custom.stderr, /RuntimeError: Проверка/);
  assert.doesNotMatch(custom.stderr, /Подсказка|<frozen runpy>|<string>/);
  const dynamic = exec(put('Динамический.py', 'exec("1 / 0")'));
  assert.equal(dynamic.status, 1);
  assert.match(dynamic.stderr, /Динамический\.py".*[\s\S]+File "<string>"/);
  assert.doesNotMatch(dynamic.stderr, /<frozen runpy>|runpy\.py/);
});
