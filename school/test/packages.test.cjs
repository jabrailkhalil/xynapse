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
const { install } = require('../extension/packages');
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
  const conflict = wheel('Workbook', '1.4', { module: 'math_ops', source: 'lesson = 66' });
  await assert.rejects(add(conflict), /файл другой библиотеки/);
  assert.deepEqual(snapshot(), before);
  assert.equal(score(), '42');
  assert.ok(!fs.readdirSync(path.dirname(target)).some(x => x.startsWith('.wheel-')));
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
