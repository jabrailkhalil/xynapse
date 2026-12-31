'use strict';

// Developer-only smoke test, launched from the repository with Node.js and
// Python 3.11+. Set XY_TEST_KUMIR_BC to the absolute path to kumir2-bc to
// additionally compile all programs with KuMir 2 and no encoding overrides.
// The classroom archive needs only index.html, .kum and .fil.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { parseField, serializeField, normalizeField } = require('../extension/kumir_field');

const py = process.env.XY_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const runner = path.resolve(__dirname, '../extension/kumir_runner.py');
const work = fs.mkdtempSync(path.join(__dirname, '.verify-'));
const read = rel => fs.readFileSync(path.join(__dirname, rel));
const input = path.join(work, 'input.json'), output = path.join(work, 'result.json');
let runs = 0;

function checkSources() {
  const compiler = process.env.XY_TEST_KUMIR_BC;
  let count = 0;
  for (const folder of ['robot', 'answers', 'turtle']) {
    const dir = path.join(__dirname, folder);
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.kum'))) {
      const source = path.join(dir, file);
      assert.equal(fs.readFileSync(source).subarray(0, 3).toString('hex'), 'efbbbf', source + ' requires a UTF-8 BOM');
      if (compiler) {
        const out = path.join(work, folder + '-' + path.basename(file, '.kum') + '.kod');
        execFileSync(compiler, ['-o=' + out, source], {
          cwd: work, windowsHide: true, timeout: 10000, env: { ...process.env, TMP: work, TEMP: work },
        });
        assert.ok(fs.statSync(out).size > 0, source);
        console.log('KuMir 2 compiled', folder + '/' + file);
      }
      count++;
    }
  }
  assert.equal(count, 9);
}

function execute(file, field) {
  const source = path.join(__dirname, file);
  const actor = field ? 'robot' : 'turtle';
  const args = ['-I', '-B', '-X', 'utf8', '-u', runner, source, '--actors', work];
  if (fs.existsSync(output)) fs.unlinkSync(output);
  fs.writeFileSync(input, JSON.stringify({ actor, field }));
  execFileSync(py, args, { cwd: work, windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
  const data = JSON.parse(fs.readFileSync(output));
  assert.equal(data.actor, actor, file);
  assert.equal(data.error, undefined, file);
  assert.equal(data.truncated, false, file);
  runs++;
  return data;
}

const expectedCounts = [[5, 2, 7], [6, 1, 7], [3, 5, 0]];
const painted = field => field.cells.filter(c => c.painted).map(c => c.y * 100 + c.x).sort((a, b) => a - b);
function checkRobot(n, field, count) {
  // Compute the goal from the topology alone. Do not prescribe a final pose.
  const goal = field.cells.filter(c => n === 2 || (c.walls & 8 && (n === 1 || !(c.walls & 4))))
    .map(c => c.y * 100 + c.x).sort((a, b) => a - b);
  assert.equal(goal.length, count);
  const result = execute('answers/0' + n + '.kum', field);
  assert.deepEqual(painted(result.field), goal);
}

function cases() {
  for (const n of [1, 2, 3]) {
    for (const [idx, letter] of ['A', 'B', 'C'].entries()) {
      const name = 'robot/0' + n + '-' + letter + '.fil';
      const field = parseField(read(name));
      assert.deepEqual(parseField(serializeField(field)), field, name);
      assert.deepEqual(painted(field), []);
      if (idx === 0) assert.deepEqual(execute('robot/0' + n + '.kum', field).steps, []);
      checkRobot(n, field, expectedCounts[n - 1][idx]);
    }
  }
  // Additional boards test single-cell edges, full passages and long runs
  // beyond the dimensions seen in the distributed examples.
  for (const length of [1, 2, 7, 31, 94]) {
    const board = cells => normalizeField({ width: 100, height: 100, x: 2, y: 96, cells });
    const cells = Array.from({ length }, (_, i) => ({ x: 2 + i, y: 96, walls: 8 }));
    checkRobot(1, board([...cells, { x: 3 + length, y: 96, walls: 8 }]), length + 1);
    checkRobot(3, board(cells), length);
    const upright = Array.from({ length }, (_, i) => ({
      x: 2, y: 96 - i, walls: i === length - 1 ? 10 : 2,
    }));
    checkRobot(2, board([...upright, { x: 1, y: 97 - length, walls: 8 }]), length + 1);
  }
}

// Partition closed paths at pen-up moves. Classify boundary points explicitly
// before ray casting so that neither coincident edges nor vertices count twice.
function shapes(paths) {
  const polygons = [];
  let current = [];
  for (const segment of paths) {
    if (segment[4]) current.push(segment);
    else if (current.length) { polygons.push(current); current = []; }
  }
  if (current.length) polygons.push(current);
  for (const polygon of polygons) {
    const [x, y] = polygon[0], [, , u, v] = polygon.at(-1);
    assert.ok(Math.abs(u - x) + Math.abs(v - y) < 1e-8);
  }
  return polygons;
}

function classify(edges, x, y) {
  let inside = false;
  for (const [a, b, c, d] of edges) {
    const cross = (x - a) * (d - b) - (y - b) * (c - a);
    if (Math.abs(cross) < 1e-8 && (x - a) * (x - c) + (y - b) * (y - d) <= 1e-8) return 0;
    if ((b > y) !== (d > y) && x < a + (y - b) * (c - a) / (d - b)) inside = !inside;
  }
  return inside ? 1 : -1;
}

function points(n, rule, expected) {
  const { paths } = execute('turtle/0' + n + '.kum');
  assert.ok(paths.every(p => p.slice(0, 4).every(v => Math.abs(v) < 20)));
  const polygons = shapes(paths);
  assert.equal(polygons.length, n === 6 ? 1 : 2);
  let count = 0;
  for (let x = -20; x <= 20; x++) {
    for (let y = -20; y <= 20; y++) {
      if (rule(...polygons.map(edges => classify(edges, x, y)))) count++;
    }
  }
  assert.equal(count, expected, 'turtle/0' + n + '.kum');
}

try {
  checkSources();
  const html = read('index.html').toString('utf8');
  const examples = [...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map(m => m[1].trim());
  const normalize = s => s.trim().replace(/\r\n/g, '\n');
  assert.deepEqual(examples.map(normalize), [4, 5, 6].map(n => normalize(read('turtle/0' + n + '.kum').toString('utf8'))));
  for (const counts of expectedCounts) assert.ok(html.includes(counts.join(' · ')));
  for (const answer of [24, 15, 32]) assert.ok(html.includes('<strong>' + answer + '</strong>'));
  cases();
  points(4, (a, b) => a >= 0 && b >= 0, 24);
  points(5, (a, b) => a > 0 && b < 0, 15);
  points(6, a => a > 0, 32);
  console.log(runs + ' Light runs passed: 3 templates, 9 fields, 15 additional fields, 3 drawings.');
} finally {
  assert.equal(path.dirname(work), __dirname);
  assert.match(path.basename(work), /^\.verify-[a-z0-9]{6}$/i);
  fs.rmSync(work, { recursive: true, force: true });
}
