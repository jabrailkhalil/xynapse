'use strict';

// node --test school/test/kumir-field.test.cjs
const assert = require('node:assert/strict');
const test = require('node:test');
const { emptyField, normalizeField, parseField, serializeField } = require('../extension/kumir_field');

test('Robot starts in the centre and each new field is independent', () => {
  const field = emptyField();
  assert.deepEqual(field, { width: 10, height: 8, x: 5, y: 4, cells: [] });
  field.cells.push({ x: 5, y: 4, painted: true });
  assert.equal(emptyField().cells.length, 0);
  assert.deepEqual(emptyField(1, 1), { width: 1, height: 1, x: 0, y: 0, cells: [] });
  assert.deepEqual(parseField('1 1\n0 0'), emptyField(1, 1));
  assert.deepEqual(normalizeField({ width: 7, height: 9 }), emptyField(7, 9));
  assert.throws(() => emptyField(0, 100), /Ширина/);
  assert.throws(() => emptyField(1, 101), /Высота/);
});

test('Kumir 2 row order, sparse coordinates, labels, partial records and decimal commas', () => {
  // Handwritten data in the format of the public courses/practicum/Fields exercises.
  const data = [
    '; Field Size: x, y', ' 4\t3 ', ' ; Robot position: x, y', ' 3 0 ', '',
    '3 2  5 1 2,75 -23.125 А Б 1', '2 1  2 0 0.0 0.0 $ $ ',
    '2 0  0 0 0 0 $ Я 0', '1 0  0 0 0 -273 Ж', '1 2  8 0 .25 +1e2',
    '0 2 0 0 0 0', '; End Of File'
  ].join('\r\n');
  const field = parseField(Buffer.from('\uFEFF' + data));
  const blank = { walls: 0, painted: false, mark: false, temperature: 0, radiation: 0, top: '', bottom: '' };
  assert.deepEqual(field, { width: 4, height: 3, x: 3, y: 0, cells: [
    { ...blank, x: 1, y: 0, temperature: -273, top: 'Ж' },
    { ...blank, x: 2, y: 0, bottom: 'Я' },
    { ...blank, x: 2, y: 1, walls: 2 },
    { ...blank, x: 1, y: 2, walls: 8, radiation: 0.25, temperature: 100 },
    { ...blank, x: 3, y: 2, walls: 5, painted: true, mark: true, radiation: 2.75, temperature: -23.125, top: 'А', bottom: 'Б' }
  ] });
  const output = serializeField(field);
  assert.match(output, /\n3 2 5 1 2\.75 -23\.125 А Б 1\n/);
  assert.match(output, /\n2 1 2 0 0 0 \$ \$\n/);
  assert.deepEqual(parseField(output), field);
  assert.equal(serializeField(parseField(output)), output);
});

test('All four wall bits are preserved without adding walls to adjacent cells', () => {
  const cells = Array.from({ length: 15 }, (_, i) => ({ x: i, y: 1, walls: i + 1 }));
  const field = { ...emptyField(16, 3), cells };
  const before = JSON.stringify(field);
  const decoded = parseField(serializeField(field));
  assert.deepEqual(decoded.cells.map(c => [c.x, c.y, c.walls]), cells.map(c => [c.x, c.y, c.walls]));
  assert.equal(JSON.stringify(field), before);
  assert.deepEqual(parseField('2 1\r0 0\r1 0 1 0 0 0'), normalizeField({
    width: 2, height: 1, x: 0, y: 0, cells: [{ x: 1, y: 0, walls: 1 }]
  }));
});

test('UTF-8, Windows-1251 and both UTF-16 byte orders retain Cyrillic cell labels', () => {
  const start = '1 1\n0 0\n0 0 0 0 0 0 ';
  const text = start + 'Ё я 1\n';
  const expected = normalizeField({ ...emptyField(1, 1), cells: [{ x: 0, y: 0, top: 'Ё', bottom: 'я', mark: true }] });
  const legacy = Buffer.concat([Buffer.from(start), Buffer.from([0xa8, 32, 0xff, 32, 49, 10])]);
  const utf16 = Buffer.from('\uFEFF' + text, 'utf16le');
  for (const bytes of [text, '\uFEFF' + text, Buffer.from(text), Uint8Array.from(Buffer.from(text)), legacy,
    utf16, Buffer.from(utf16).swap16()]) assert.deepEqual(parseField(bytes), expected);
});

test('Invalid or conflicting records fail at their original line, including blank lines and comments', () => {
  const header = '; 1\n2 3\n0 1\n\n';
  for (const bad of ['-1 0 0 0 0 0', '2 0 0 0 0 0', '1 3 0 0 0 0', '1 2 1.5 0 0 0',
    '0 0 16 0 0 0', '0 0 0 2 0 0', '0 0 1 0 -1 0', '0 0 0 1 0 -273.01', '0 0 1 0 0 NaN',
    '0 0 0 0 1e400 0', '0 0 0 0 0', '0 0 0 0 0 0 1 2 3 4', '0 0 0 0 0 0 $ $ 2',
    '0 0 0 0 0 0 AB', '0 0 0 0 0 0 $ 💗']) {
    assert.throws(() => parseField(header + bad), /Строка 5\./, bad);
  }
  assert.throws(() => parseField(header + '1 2 0 0 0 0\n1 2 1 0 0 0'), /Строка 6.*дважды/);
  for (const data of [null, {}, '', ' ; text\n', '0 0', '10 10', '1 2 3', '3 3\n2', '1 1\n1 0', '3 3\n1 -1',
    '101 1\n0 0', '1 1\n0 0\x00', Buffer.from([0xff, 0xfe, 1]), Buffer.alloc(2 * 1024 * 1024 + 1)]) {
    assert.throws(() => parseField(data));
  }
});

test('Object validation rejects invalid edits before serializing the file', () => {
  const field = emptyField();
  for (const invalid of [null, {}, { ...field, height: '2' }, { ...field, x: null }, { ...field, y: 8 },
    { ...field, cells: {} }, { ...field, cells: [null] }]) assert.throws(() => serializeField(invalid));
  for (const invalid of [{ x: 10 }, { y: 1.2 }, { painted: 1 }, { mark: '0' }, { walls: -1 }, { walls: 16 },
    { radiation: Infinity }, { temperature: NaN }, { temperature: '3' }, { top: '$' }, { top: ' ' },
    { top: 'xy' }, { top: '\n' }, { bottom: '\udcff' }, { bottom: '\u202E' }]) {
    assert.throws(() => serializeField({ ...field, cells: [{ x: 0, y: 0, ...invalid }] }));
  }
});

test('Full 100 by 100 field round-trips with marks, walls and fractional measurements', () => {
  const cells = Array.from({ length: 10000 }, (_, i) => ({
    x: i % 100, y: Math.floor(i / 100), mark: true, painted: Boolean(i & 1), walls: i % 16,
    top: 'Ж', bottom: ';', temperature: i / 100 - 100, radiation: i / 1000
  }));
  const field = { ...emptyField(100, 100), cells };
  assert.deepEqual(parseField(Buffer.from(serializeField(field))), field);
});
