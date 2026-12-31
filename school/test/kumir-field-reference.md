# KuMir 2 Robot field compatibility

**13 fields and 367 nonempty cells matched.** The check compares each input row to the parsed values, then exports and reopens each field. It covers dimensions, starting position, walls, paint, labels, radiation, temperature and target marks. Comments, whitespace and decimal formatting can change during export. This comparison uses the [practicum data](https://github.com/victor-yacovlev/kumir2/tree/c109134fc832fec24015f8de7e73a33118d72e47/courses/practicum/Fields) at [`c109134fc832`](https://github.com/victor-yacovlev/kumir2/commit/c109134fc832fec24015f8de7e73a33118d72e47). It does not launch the KuMir desktop application.

The [reader and writer](https://github.com/victor-yacovlev/kumir2/blob/c109134fc832fec24015f8de7e73a33118d72e47/src/actors/robot/rfield.cpp#L2675-L2740) use zero-based coordinates. The [wall bits](https://github.com/victor-yacovlev/kumir2/blob/c109134fc832fec24015f8de7e73a33118d72e47/src/actors/robot/cfield.h#L11-L18) are 1 left, 2 right, 4 below and 8 above. An interior wall may appear on either side. Light accepts up to 100 × 100 cells and 2 MiB per file, and exports UTF-8.

## Reproduce

Use a local copy of the linked revision. In a Node.js session at the Xynapse repository root, set `folder` to its fields directory and run this check.

```js
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseField, serializeField } = require('./school/extension/kumir_field');
const folder = '../kumir2/courses/practicum/Fields';
const files = [
  '1_1.fil', 'repeat_example.fil', '5_2.fil', '6_2_2.fil', '7_1_3.fil',
  '7_2_1.fil', '7_3_1.fil', '7_5_1.fil', '8_3_3.fil', '9_2_2.fil',
  '10_1_2.fil', '13_1_2.fil', 'labirint2.fil'
];
let cells = 0;
for (const name of files) {
  const bytes = readFileSync(join(folder, name));
  const field = parseField(bytes);
  assert.deepEqual(parseField(serializeField(field)), field, name);
  const [size, robot, ...rows] = bytes.toString('utf8').split(/\r?\n/).map(s => s.trim())
    .filter(s => s && !s.startsWith(';')).map(s => s.split(/\s+/));
  assert.deepEqual(size.map(Number), [field.width, field.height]);
  assert.deepEqual(robot.map(Number), [field.x, field.y]);
  assert.equal(field.cells.length, rows.length);
  for (const [x, y, walls, paint, rad, temp, a = '$', b = '$', mark = '0'] of rows) {
    const cell = field.cells.find(c => c.x === +x && c.y === +y);
    assert.deepEqual(cell, { x: +x, y: +y, walls: +walls, painted: paint === '1',
      radiation: +rad, temperature: +temp, top: a === '$' ? '' : a,
      bottom: b === '$' ? '' : b, mark: mark === '1' }, name);
    cells++;
  }
}
assert.equal(cells, 367);
console.log(files.length, 'fields and', cells, 'cells matched');
```

Run `node --test school/test/kumir-field.test.cjs school/test/actor-isolation.test.cjs` for the offline tests with generated inputs. They also cover Windows-1251, UTF-16 with a byte order mark, a 100 × 100 field, invalid data, saving and switching documents.
