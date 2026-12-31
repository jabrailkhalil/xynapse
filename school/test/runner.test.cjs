'use strict';

// node --test school/test/runner.test.cjs
// Set XY_TEST_PYTHON and XY_TEST_CPP to the packaged python.exe and g++.exe for integration tests.
// Use ELECTRON_RUN_AS_NODE=1 and Xynapse.exe instead of node to check the bundled JS runtime.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const scratch = path.resolve(require('node:os').tmpdir());
const { spawnSync } = require('node:child_process');
const { runFile, stop } = require('../extension/runner.js');

const python = process.env.XY_TEST_PYTHON;
const compiler = process.env.XY_TEST_CPP;
const extensionPath = path.resolve(__dirname, '../extension');
const runner = path.join(extensionPath, 'school_runner.py');
const args = ['-I', '-B', '-X', 'utf8', '-u', runner];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(scratch, 'runner-урок & (а) %TEMP% ! $-'));
  t.after(() => {
    stop();
    assert.equal(path.dirname(dir), scratch);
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
      ? fs.mkdtempSync(path.join(scratch, 'runner-сборка & ')) : undefined;
    if (build) t.after(() => {
      assert.equal(path.dirname(build), scratch);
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

test('Windows opens mixed-case script extensions in the selected language', {
  skip: process.platform !== 'win32' || !python,
}, t => {
  const { put, exec } = fixture(t);
  for (const [file, program] of [
    ['Решение.TS', 'const value: number = 42; console.log(value)'],
    ['Модуль.MjS', 'import { basename } from "node:path"; console.log(basename("a/42"))'],
    ['Импорт.JS', 'import { basename } from "node:path"; console.log(basename("a/42"))'],
  ]) {
    const result = exec(put(file, program));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /42/);
  }
});

test('isolated Python loads sibling modules and accepts Cyrillic input', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  put('lesson.py', 'name = "Привет"');
  const result = exec(put('моя программа.py', 'from lesson import name\nprint(name, input())\n'), 'Мир\n');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Привет Мир/);
});

test('Python steps keep pasted program input separate and drain output before the next pause', {
  skip: !python,
}, async t => {
  const { createPythonSession } = require('../extension/python_session');
  let terminal, output = '';
  const subscribe = () => ({ dispose() {} });
  const session = createPythonSession({
    EventEmitter: class { fire(text) { output += text; } dispose() {} },
    ThemeIcon: class {}, ThemeColor: class {}, TerminalLocation: { Panel: 1 },
    commands: { executeCommand() {} },
    workspace: { isTrusted: true, onDidCloseTextDocument: subscribe, onDidChangeTextDocument: subscribe },
    window: {
      visibleTextEditors: [], createTextEditorDecorationType: subscribe, onDidChangeVisibleTextEditors: subscribe,
      createTerminal({ pty }) {
        terminal = pty;
        return { show: pty.open, dispose: pty.close };
      },
    },
  }, { python });
  t.after(() => session.dispose());
  const { put } = fixture(t);
  const wait = async text => {
    const deadline = Date.now() + 8000;
    while (!output.includes(text) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(output.includes(text), text + ' missing from ' + output.slice(-200));
  };
  session.start('debug', put('Шаги.py', [
    'a = int(input("a? "))', 'b = int(input("b? "))',
    'print("Я" * 100000 + " Конец")', 'print("Ответ", a + b)',
  ].join('\n')));
  await wait('Строка 1');
  assert.ok(session.step());
  await wait('a? ');
  terminal.handleInput('10\r\n32\r\n');
  await wait('Строка 2');
  assert.ok(session.step());
  await wait('Строка 3');
  assert.ok(session.step());
  await wait('Строка 4');
  assert.equal(output.split('Я').length - 1, 100000);
  assert.match(output.slice(-80), /Конец\r\nСтрока 4$/);
  assert.ok(session.resume());
  await wait('Программа выполнена.');
  assert.match(output, /Ответ 42/);
  terminal.handleInput('\r');
  assert.equal(session.active, false);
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
  const syntax = exec(put('синтаксис.sql', 'SELEC 1;'));
  assert.notEqual(syntax.status, 0);
  assert.match(syntax.stderr, /строки 1.*Синтаксическая ошибка возле "SELEC"/);
  assert.doesNotMatch(syntax.stderr, /Проверь|Подсказка/);
  const attach = exec(put('attach.sql', "ATTACH 'file.db' AS test;"));
  assert.notEqual(attach.status, 0);
  assert.match(attach.stderr, /отключена/);
});

test('SQL points at the query after comments and handles embedded NUL', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  for (const suffix of ['', ';']) {
    const result = exec(put('Урок.sql', [
      'SELECT 42; -- Первый ответ', '/* Блок;', '   комментария */', '-- Вторая часть',
      '  SELECT * FROM неизвестная' + suffix,
    ].join('\r\n')));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /строки 5.*Нет таблицы неизвестная/);
  }
  const nul = exec(put('Пустой символ.sql', 'SELECT 1;\nSELECT \0;'));
  assert.equal(nul.status, 1);
  assert.match(nul.stderr, /строке 2.*нулевой символ/);
  assert.doesNotMatch(nul.stderr, /Traceback|sql_runner/);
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
  assert.doesNotMatch(bad.stdout, /Исправьте|Подсказка/);
});

test('C++17 reads and writes UTF-8 file names with ordinary fstream paths', {
  skip: !python || !compiler,
}, t => {
  const { dir, put, exec } = fixture(t);
  put('Граф 1.txt', '6 9\n');
  const result = exec(put('Задача.cpp', [
    '#include <fstream>', '#include <iostream>',
    'int main() {',
    '  std::ifstream input("Граф 1.txt");',
    '  int n, m;',
    '  if (!(input >> n >> m)) return 1;',
    '  std::ofstream output("Решение 你好.txt");',
    '  output << "Вершин " << n << ", рёбер " << m;',
    '  return output ? 0 : 2;',
    '}',
  ].join('\n')));
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal(fs.readFileSync(path.join(dir, 'Решение 你好.txt'), 'utf8'), 'Вершин 6, рёбер 9');
  assert.equal(fs.readdirSync(dir).length, 3);
});

test('school SDK supports windows.h by itself and threaded C++17 programs', {
  skip: process.platform !== 'win32' || !python || !compiler,
}, t => {
  const { put, exec } = fixture(t);
  const win = exec(put('система.cpp', [
    '#include <windows.h>', '#include <iostream>',
    'int main(){ Sleep(1); std::cout << (GetCurrentProcessId()!=0 ? 42 : 0); }',
  ].join('\n')));
  assert.equal(win.status, 0, win.stderr);
  assert.match(win.stdout, /42/);
  const lib = exec(put('поток.cpp', [
    '#include <bits/stdc++.h>', '#include <filesystem>', '#include <thread>',
    '#include <future>', '#include <mutex>', '#include <atomic>', '#include <memory_resource>',
    'int main(){ std::atomic<int> n{41}; std::thread t([&](){++n;}); t.join();',
    'std::cout << (std::filesystem::exists(".") ? n.load() : 0); }',
  ].join('\n')));
  assert.equal(lib.status, 0, lib.stderr);
  assert.match(lib.stdout, /42/);
});

test('library installation accepts only named wheels and explicit local targets', () => {
  const { validName, argumentsFor } = require('../extension/packages');
  for (const value of ['numpy', 'my_package', 'example.a-b==1.0.2', 'pillow==10.0.0']) {
    assert.ok(validName(value));
  }
  for (const value of ['', '.', '--user', '-r notes.txt', 'git+https://site.test/x', '../x', 'one two', 'a&&b', 'x@y']) {
    assert.equal(validName(value), false);
    assert.throws(() => argumentsFor(value, scratch, false));
  }
  const file = path.join(scratch, 'школа 7А', 'library.whl');
  const args = argumentsFor(file, scratch, true);
  assert.equal(args.at(-1), file);
  assert.ok(args.includes('--no-index') && args.includes('--only-binary=:all:'));
  assert.equal(args[args.indexOf('--target') + 1], scratch);
  assert.throws(() => argumentsFor('setup.py', scratch, true));
  assert.throws(() => argumentsFor('colorama', '.', false));
});

test('Python errors end with the native exception and contain no launcher frames or advice', { skip: !python }, t => {
  const { put, exec } = fixture(t);
  const cases = [
    ['print(unknown_name)', /^NameError: .*unknown_name/],
    ['print(1 / 0)', /^ZeroDivisionError: division by zero/],
    ['print(1 + "a")', /^TypeError: unsupported operand/],
    ['print([1][3])', /^IndexError: list index out of range/],
    ['int("привет")', /^ValueError: invalid literal/],
    ['import missing_lesson_module', /^ModuleNotFoundError: .*missing_lesson_module/],
    ['if True print(42)', /^SyntaxError: invalid syntax/],
    ['    print(42)', /^IndentationError: unexpected indent/],
  ];
  for (const [source, original] of cases) {
    const result = exec(put('Задача.py', '# урок\n' + source));
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /Код завершения — 1/);
    assert.match(result.stderr, /Задача\.py", line 2/);
    assert.match(result.stderr.trimEnd().split(/\r?\n/).at(-1), original);
    assert.doesNotMatch(result.stdout + result.stderr, /Подсказка|Проверьте|Например|Исправьте/);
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
