'use strict';

// XY_TEST_PYTHON points to the exact interpreter used by the classroom IDE.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { install, installed, remove, createInstaller } = require('../extension/packages');
const python = process.env.XY_TEST_PYTHON;
const token = { onCancellationRequested() { return { dispose() {} }; } };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-урок '));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('xy-урок '));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const target = path.join(root, 'packages', 'test');
  const run = (source, ...args) => execFileSync(python, ['-I', '-B', '-X', 'utf8', '-c', source, ...args],
    { windowsHide: true, cwd: root, timeout: 10000, encoding: 'utf8' }).trim();
  const wheel = (name, version, { module = name, source = 'answer=' + version, requires = [] } = {}) => {
    const normalized = name.toLowerCase().replace(/[-_.]+/g, '_');
    const file = path.join(root, normalized + '-' + version + '-py3-none-any.whl');
    run([
      'import base64, hashlib, sys, zipfile',
      'file, name, normalized, ver, module, source, *requires = sys.argv[1:]',
      'info = normalized + "-" + ver + ".dist-info/"',
      'with zipfile.ZipFile(file, "w") as w:',
      '    w.writestr("classroom/" + module + ".py", source)',
      '    if name == "lesson_b" and ver == "1.0": w.writestr("classroom/old.py", "old=True")',
      '    deps = "".join("Requires-Dist: " + req + "\\n" for req in requires)',
      '    w.writestr(info + "METADATA", f"Metadata-Version: 2.1\\nName: {name}\\nVersion: {ver}\\n" + deps)',
      '    w.writestr(info + "WHEEL", "Wheel-Version: 1.0\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n")',
      '    rows = []',
      '    for entry in w.namelist():',
      '        raw = w.read(entry)',
      '        digest = base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode("ascii").rstrip("=")',
      '        rows.append(f"{entry},sha256={digest},{len(raw)}\\n")',
      '    w.writestr(info + "RECORD", "".join(rows) + info + "RECORD,,\\n")',
    ].join('\n'), file, name, normalized, version, module, source, ...requires);
    return file;
  };
  return { root, run, target, wheel };
}

test('offline install preserves shared namespaces, upgrades cleanly and rejects a damaged wheel', { skip: !python }, async t => {
  const { root, run, target, wheel } = fixture(t);
  const wheels = [wheel('lesson_a', '1.0'), wheel('lesson_b', '1.0')];
  // Two editor windows can share the same profile.
  assert.deepEqual(await Promise.all(wheels.map(file => install(python, file, target, true, token))), [true, true]);
  const answers = () => run('import sys; sys.path.append(sys.argv[1]); from classroom import lesson_a, lesson_b; print(lesson_a.answer, lesson_b.answer)', target);
  assert.equal(answers(), '1.0 1.0');
  assert.equal(await install(python, wheel('lesson_b', '2.0'), target, true, token), true);
  const damaged = path.join(root, 'broken-1.0-py3-none-any.whl');
  fs.writeFileSync(damaged, 'truncated');
  await assert.rejects(install(python, damaged, target, true, token), /совместимость/);
  assert.equal(answers(), '1.0 2.0');
  assert.deepEqual(fs.readdirSync(target).filter(x => x.endsWith('.dist-info')).sort(),
    ['lesson_a-1.0.dist-info', 'lesson_b-2.0.dist-info']);
  assert.equal(fs.existsSync(path.join(target, 'classroom', 'old.py')), false);
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
});

test('a sibling wheel supplies an offline dependency and a conflicting package cannot replace it', { skip: !python }, async t => {
  const { run, target, wheel } = fixture(t);
  const art = wheel('School-Art', '1.0', {
    module: 'art', source: 'from .math_ops import answer\nscore = answer + 1', requires: ['school-math==1.1'],
  });
  const add = file => install(python, file, target, true, token);
  await assert.rejects(add(art), /совместимость/);
  assert.equal(fs.existsSync(target), false);

  wheel('School.Math', '1.1', { module: 'math_ops', source: 'answer = 41' });
  assert.equal(await add(art), true);
  const score = () => run('import sys; sys.path.insert(0, sys.argv[1]); from classroom.art import score; print(score)', target);
  assert.equal(score(), '42');
  const snapshot = () => fs.readdirSync(target, { recursive: true }).sort()
    .map(name => path.join(target, name)).filter(file => fs.statSync(file).isFile())
    .map(file => [file, fs.readFileSync(file)]);
  const before = snapshot();
  const [artEntry, mathEntry] = await installed(target);
  assert.deepEqual([artEntry.label, mathEntry.label], ['school-art', 'school-math']);
  await assert.rejects(remove(python, target, mathEntry.folder), /school-art.*зависит/);
  await assert.rejects(add(wheel('School.Math', '2.0', { module: 'math_ops', source: 'answer = 12' })),
    /school-art.*зависит/);
  assert.deepEqual(snapshot(), before);
  const conflict = wheel('Workbook', '1.4', { module: 'math_ops', source: 'lesson = 66' });
  await assert.rejects(add(conflict), /файл другой библиотеки/);
  assert.deepEqual(snapshot(), before);
  assert.equal(score(), '42');
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
  assert.equal(await remove(python, target, artEntry.folder), true);
  assert.deepEqual(await installed(target), [mathEntry]);
  assert.equal(fs.existsSync(path.join(target, 'classroom', 'art.py')), false);
  assert.ok(fs.existsSync(path.join(target, 'classroom', 'math_ops.py')));
  assert.equal(await remove(python, target, mathEntry.folder), true);
  assert.deepEqual(await installed(target), []);
});

test('one offline install rejects conflicting wheel records but permits an identical shared module', { skip: !python }, async t => {
  const { run, target, wheel } = fixture(t);
  const module = 'shared_math';
  const source = 'answer = 42';
  const requires = ['school-math==1.1'];
  wheel('School.Math', '1.1', { module, source });
  const add = file => install(python, file, target, true, token);
  // Both files are staged by the same pip call, before there is a profile to merge.
  const conflict = wheel('School-Art', '1.0', { module, source: 'answer = 17', requires });
  await assert.rejects(add(conflict), /файл другой библиотеки/);
  assert.equal(fs.existsSync(target), false);

  const compatible = wheel('School-Art', '1.1', { module, source, requires });
  assert.equal(await add(compatible), true);
  const records = ['school_art', 'school_math'].map(name =>
    fs.readFileSync(path.join(target, name + '-1.1.dist-info', 'RECORD'), 'utf8')
      .split(/\r?\n/).find(row => row.startsWith('classroom/shared_math.py,')));
  assert.match(records[0], /,sha256=[A-Za-z0-9_-]{43},11$/);
  assert.equal(records[0], records[1]);
  assert.equal(run('import sys; sys.path.insert(0, sys.argv[1]); from classroom.shared_math import answer; print(answer)', target), '42');
  await remove(python, target, 'school_art-1.1.dist-info');
  assert.equal(run('import sys; sys.path.insert(0, sys.argv[1]); from classroom.shared_math import answer; print(answer)', target), '42');
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
});

test('offline installation makes zero HTTP requests for a direct URL in a sibling dependency', { skip: !python }, async t => {
  const { target, wheel } = fixture(t);
  const remote = wheel('school_brush', '1.0');
  const bytes = fs.readFileSync(remote);
  fs.unlinkSync(remote); // Only the loopback server can provide this dependency.
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length });
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/' + path.basename(remote);
    wheel('school_palette', '1.0', { requires: ['school-brush @ ' + url] });
    const art = wheel('school_art', '1.0', { requires: ['school-palette==1.0'] });
    await assert.rejects(install(python, art, target, true, token), /зависимость.*сети/i);
    assert.equal(requests, 0);
    assert.equal(fs.existsSync(target), false);
    assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('cancelled pip and unavailable Python leave the existing profile intact', { skip: !python }, async t => {
  const { root, wheel, target } = fixture(t);
  fs.mkdirSync(target, { recursive: true });
  const original = path.join(target, 'keep.py');
  fs.writeFileSync(original, 'answer = 42');
  const file = wheel('lesson_a', '1.0');
  const cancel = { isCancellationRequested: false, onCancellationRequested(callback) {
    this.isCancellationRequested = true;
    callback();
    return { dispose() {} };
  } };
  assert.equal(await install(python, file, target, true, cancel), false);
  await assert.rejects(install(path.join(root, 'absent'), file, target, true, token), /запустить Python/);
  assert.deepEqual(fs.readdirSync(target), ['keep.py']);
  assert.equal(fs.readFileSync(original, 'utf8'), 'answer = 42');
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
});

test('a stale selection or changed library cannot remove files', { skip: !python }, async t => {
  const { run, target, wheel } = fixture(t);
  assert.deepEqual(await installed(target), []);
  await install(python, wheel('example', '2.0'), target, true, token);
  await assert.rejects(remove(python, target, '../example-2.0.dist-info'), /списка/);
  await assert.rejects(remove(python, target, 'example-1.0.dist-info'), /изменился/);
  assert.equal(run('import sys; sys.path.insert(0, sys.argv[1]); from classroom.example import answer; print(answer)', target), '2.0');
  const changed = path.join(target, 'classroom', 'example.py');
  fs.writeFileSync(changed, 'answer = 7');
  await assert.rejects(remove(python, target, 'example-2.0.dist-info'), /повреждены/);
  assert.equal(fs.readFileSync(changed, 'utf8'), 'answer = 7');
  assert.equal((await installed(target))[0].description, '2.0');
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
});

function picker(t, online = true) {
  const { root } = fixture(t);
  const context = { globalStorageUri: { fsPath: root, scheme: 'file' } };
  const { XY_LIGHT_PACKAGES: target } = require('../extension/runtime').packages(context);
  const queue = [];
  const workspace = { isTrusted: true, getConfiguration(section) {
    assert.equal(section, 'xynapseLight.python');
    return { get(key, fallback) {
      assert.equal(key, 'allowOnlinePackages');
      assert.equal(fallback, true);
      return online;
    } };
  } };
  const window = { showQuickPick(items) {
    const next = queue.shift();
    assert.ok(next, 'unexpected picker');
    return next(items);
  }, withProgress() { assert.fail('No changes without a confirmed selection'); } };
  const env = {};
  const choose = createInstaller({ window, workspace, env, QuickPickItemKind: { Separator: -1 } }, context);
  return { target, queue, workspace, window, env, choose, disable() { online = false; } };
}

test('the local catalogue can prefill a package or an exact pin without installing it', async t => {
  const { choose, queue, target, window, disable } = picker(t);
  queue.push(items => items.find(x => x.catalogue), items => {
    const game = items.find(x => x.label === 'pygame-ce');
    assert.equal(game.detail, 'import pygame');
    return game;
  });
  window.showInputBox = prompt => {
    assert.equal(prompt.value, 'pygame-ce');
    assert.equal(prompt.validateInput('pygame-ce==2.5.4'), null);
    assert.ok(prompt.validateInput('https://site.test/wheel.whl'));
    disable();
    return 'pygame-ce';
  };
  await choose();
  assert.equal(queue.length, 0);
  assert.equal(fs.existsSync(target), false);
});

test('offline profile lists local wheels with versions and keeps them on cancel', async t => {
  const { choose, queue, target, window } = picker(t, false);
  const marker = path.join(target, 'lesson_one-1.0.dist-info');
  fs.mkdirSync(marker, { recursive: true });
  fs.writeFileSync(path.join(target, 'not-a-package-9.dist-info'), '');
  fs.writeFileSync(path.join(target, 'test.pth'), 'import no_real_module');
  queue.push(items => {
    assert.deepEqual(items.filter(i => i.kind !== -1).map(i => i.label), ['Из файла .whl', 'lesson-one']);
    assert.equal(items.at(-1).description, '1.0');
    return items.at(-1);
  }, items => {
    assert.ok(items.every(i => i.local || i.remove));
    return items.find(i => i.remove);
  });
  window.showWarningMessage = (message, opts, button) => {
    assert.match(message, /lesson-one 1.0/);
    assert.equal(opts.modal, true);
    assert.equal(button, 'Удалить');
    return undefined;
  };
  await choose();
  assert.equal(queue.length, 0);
  assert.ok(fs.existsSync(marker));
});

test('untrusted workspaces and remote paths cannot modify a profile', async t => {
  const { choose, queue, target, window, workspace, env } = picker(t, false);
  workspace.isTrusted = false;
  await assert.rejects(choose(), /доверенном/);
  workspace.isTrusted = true;
  env.remoteName = 'remote';
  await assert.rejects(choose(), /доверенном/);
  env.remoteName = undefined;
  queue.push(items => items[0]);
  window.showOpenDialog = () => [{ scheme: 'file', authority: 'remote', fsPath: 'wheel.whl' }];
  await assert.rejects(choose(), /локальный файл/);
  const { argumentsFor } = require('../extension/packages');
  assert.throws(() => argumentsFor('//remote/files/school.whl', target, true));
  assert.equal(fs.existsSync(target), false);
});

test('the offline pip guard also refuses external programs', { skip: !python }, t => {
  const { root, target, run } = fixture(t);
  const { argumentsFor } = require('../extension/packages');
  const args = argumentsFor(path.join(root, 'sample.whl'), target, true);
  // Trigger the audit event without starting an actual executable.
  const policy = args[args.indexOf('-c') + 1];
  assert.equal(run([
    'import runpy, sys',
    'runpy.run_module = lambda *a, **kw: None',
    'exec(sys.argv[1])',
    'try: sys.audit("subprocess.Popen", "example", [], None, {})',
    'except OSError as exc: print(exc)',
  ].join('\n'), policy), 'XY_LIGHT_OFFLINE_PROCESS');
});
