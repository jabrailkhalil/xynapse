'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const processApi = require('node:child_process');
const { EventEmitter } = require('node:events');

const win = process.platform === 'win32';
const exe = win ? 'kumir2-open.exe' : 'kumir2-open';
const file = fsPath => ({ scheme: 'file', fsPath });
const lesson = file(path.resolve('Класс & %TEMP%!', 'решение (1).kum'));
const trusted = path.resolve('Программы', 'КуМир 2', 'bin', exe);

function fixture(t) {
  const events = { launches: [], updates: [], dialogs: 0, warnings: [] };
  const files = new Set([lesson.fsPath, trusted]);
  const config = { workspaceValue: path.join(path.dirname(lesson.fsPath), exe) };
  files.add(config.workspaceValue);
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    workspace: {
      isTrusted: true,
      getConfiguration(section) {
        assert.equal(section, 'xynapseLight.kumir');
        return {
          inspect(key) { assert.equal(key, 'executable'); return config; },
          async update(...args) { events.updates.push(args); }
        };
      }
    },
    window: {
      async showInformationMessage(_, action) { return action; },
      async showOpenDialog() { events.dialogs++; return events.selection; },
      async showWarningMessage(message) { events.warnings.push(message); }
    }
  };
  t.mock.method(fs, 'readdir', async () => []);
  t.mock.method(fs, 'stat', async name => ({ isFile: () => files.has(name) }));
  t.mock.method(fs, 'access', async name => { assert.ok(files.has(name)); });
  t.mock.method(processApi, 'spawn', (...args) => {
    events.launches.push(args);
    const child = new EventEmitter();
    child.unref = () => { events.detached = true; };
    process.nextTick(() => child.emit(events.fail ? 'error' : 'spawn'));
    return child;
  });
  const key = require.resolve('../extension/kumir');
  delete require.cache[key];
  const { openExternal } = require(key);
  t.after(() => { delete require.cache[key]; });
  return { events, files, config, vscode, open: (uri = lesson) => openExternal(vscode, uri) };
}

test('Kumir 2 opens exactly one saved file without running it via shell', async t => {
  const { config, events, open } = fixture(t);
  config.globalValue = trusted;
  assert.equal(await open(), true);
  assert.deepEqual(events.launches, [[trusted, [lesson.fsPath], {
    shell: false, detached: true, stdio: 'ignore', cwd: path.dirname(trusted)
  }]]);
  assert.equal(events.detached, true);
  assert.deepEqual(events.updates, []);
});

test('ignore workspace settings, cancellation in either dialog has no effect', async t => {
  const { events, vscode, open } = fixture(t);
  assert.equal(await open(), false);
  vscode.window.showInformationMessage = async () => undefined;
  assert.equal(await open(), false);
  assert.equal(events.dialogs, 1);
  assert.deepEqual(events.launches, []);
  assert.deepEqual(events.updates, []);
});

test('save only a validated choice in user settings after a successful launch', async t => {
  const { open, files, events, config } = fixture(t);
  config.globalValue = 'kumir2-open';
  const invalid = path.resolve('Программы', 'other.exe');
  files.add(invalid);
  events.selection = [file(invalid)];
  await assert.rejects(open(), /Выберите/);
  assert.equal(events.launches.length, 0);
  events.selection = [file(trusted)];
  events.fail = true;
  await assert.rejects(open(), /Не удалось открыть/);
  assert.deepEqual(events.updates, []);
  events.fail = false;
  assert.equal(await open(), true);
  assert.deepEqual(events.updates, [['executable', trusted, 1]]);
});

test('reject non-local, nonexistent, non-Kumir and untrusted documents', async t => {
  const { open, vscode, config, events } = fixture(t);
  config.globalValue = trusted;
  for (const uri of [
    { ...lesson, authority: 'school' }, { ...lesson, scheme: 'untitled' },
    file('task.kum'), file(path.resolve('unknown.kum')), file(lesson.fsPath + '.txt')
  ]) await assert.rejects(open(uri), /\.kum/);
  vscode.workspace.isTrusted = false;
  await assert.rejects(open(), /доверенном/);
  assert.equal(events.launches.length, 0);
});

test('discover a standard system installation on an explicit open command', async t => {
  const { files, open, events } = fixture(t);
  const root = win ? process.env.ProgramFiles : '/opt';
  fs.readdir.mock.mockImplementation(async folder => folder === root ?
    [{ name: 'Kumir-2.1', isDirectory: () => true }] : []);
  const binary = path.join(root, 'Kumir-2.1', 'bin', exe);
  files.add(binary);
  assert.equal(await open(), true);
  assert.equal(events.launches[0][0], binary);
  assert.equal(events.dialogs, 0);
});
