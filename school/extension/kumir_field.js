'use strict';

// Kumir 2 Robot .fil, based on the public format written by
// https://github.com/victor-yacovlev/kumir2/blob/master/src/actors/robot/rfield.cpp
// Coordinates are zero-based. The perimeter is implicit. An interior wall can
// be stored on either side. Preserve those bits instead of duplicating them.
const { TextDecoder } = require('node:util');
const MAX_BYTES = 2 * 1024 * 1024;
const SIDE = 100;

function fail(line, message) {
  throw new Error((line ? 'Строка ' + line + '. ' : '') + message);
}

function integer(n, min, max, name, line) {
  if (!Number.isInteger(n) || n < min || n > max) {
    fail(line, name + ' — целое число от ' + min + ' до ' + max + '.');
  }
  return n || 0;
}

function measurement(n, min, name, line) {
  if (!Number.isFinite(n) || n < min || !Number.isFinite(Math.fround(n))) {
    fail(line, name + ' — число не меньше ' + min + ' в диапазоне КуМир.');
  }
  return n || 0;
}

function symbol(value, line) {
  // Upstream uses one QChar. "$" is reserved as the empty label in the file.
  if (typeof value !== 'string' || value.length > 1 || /[$\s\p{C}\uFFFD]/u.test(value)) {
    fail(line, 'Для надписи нужен один видимый символ, кроме «$».');
  }
  return value;
}

function dimensions(width, height, line) {
  integer(width, 1, SIDE, 'Ширина поля', line);
  integer(height, 1, SIDE, 'Высота поля', line);
}

function position(field, x, y, line) {
  integer(x, 0, field.width - 1, 'Координата X', line);
  integer(y, 0, field.height - 1, 'Координата Y', line);
}

function emptyField(width = 10, height = 8) {
  dimensions(width, height);
  return { width, height, x: Math.floor(width / 2), y: Math.floor(height / 2), cells: [] };
}

function append(field, seen, cell, line) {
  if (!cell || typeof cell !== 'object' || Array.isArray(cell)) fail(line, 'Ожидается клетка поля.');
  const { x, y, walls = 0, painted = false, mark = false, temperature = 0, radiation = 0, top = '', bottom = '' } = cell;
  position(field, x, y, line);
  const id = y * field.width + x;
  if (seen.has(id)) fail(line, 'Клетка (' + x + ', ' + y + ') указана дважды.');
  seen.add(id);
  integer(walls, 0, 15, 'Код стен', line);
  if (typeof painted !== 'boolean' || typeof mark !== 'boolean') fail(line, 'Проверьте закраску и метку клетки.');
  measurement(temperature, -273, 'Температура', line);
  measurement(radiation, 0, 'Радиация', line);
  symbol(top, line);
  symbol(bottom, line);
  if (walls || painted || mark || temperature || radiation || top || bottom) {
    field.cells.push({ x: x || 0, y: y || 0, walls: walls || 0, painted, mark,
      temperature: temperature || 0, radiation: radiation || 0, top, bottom });
  }
}

function ordered(field) {
  field.cells.sort((a, b) => a.y - b.y || a.x - b.x);
  return field;
}

function normalizeField(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(0, 'Ожидается поле Робота.');
  const { width, height, x = Math.floor(width / 2), y = Math.floor(height / 2), cells = [] } = input;
  dimensions(width, height);
  const field = { width, height, x: x === 0 ? 0 : x, y: y === 0 ? 0 : y, cells: [] };
  position(field, field.x, field.y);
  if (!Array.isArray(cells) || cells.length > width * height) fail(0, 'Проверьте список клеток поля.');
  const seen = new Set();
  for (const cell of cells) append(field, seen, cell);
  return ordered(field);
}

function decode(input) {
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) fail(0, 'Ожидается текст файла .fil.');
  if (input.length > MAX_BYTES || (typeof input === 'string' && Buffer.byteLength(input) > MAX_BYTES)) {
    fail(0, 'Файл обстановки больше 2 МБ.');
  }
  if (typeof input === 'string') return input.replace(/^\uFEFF/, '');
  const utf16 = input[0] === 0xff && input[1] === 0xfe ? 'utf-16le' :
    input[0] === 0xfe && input[1] === 0xff ? 'utf-16be' : undefined;
  try {
    return new TextDecoder(utf16 || 'utf-8', { fatal: true }).decode(input);
  } catch {
    if (!utf16 && !(input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf)) {
      // Some classroom archives predate UTF-8.
      try { return new TextDecoder('windows-1251', { fatal: true }).decode(input); } catch {}
    }
    fail(0, 'Не удалось прочитать кодировку файла .fil. Сохраните его в UTF-8.');
  }
}

function number(text, real = false) {
  if (!real) return /^[+-]?\d+$/.test(text) ? Number(text) : NaN;
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(text)
    ? Number(text.replace(',', '.')) : NaN;
}

function parseField(input) {
  const text = decode(input);
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)) fail(0, 'Ожидается текстовый файл обстановки .fil.');
  const seen = new Set();
  let field, hasRobot = false, line = 0;
  for (const raw of text.split(/\r\n?|\n/)) {
    line++;
    const row = raw.trim();
    if (!row || row.startsWith(';')) continue;
    const values = row.split(/\s+/, 10);
    const x = number(values[0]), y = number(values[1]);
    if (!field) {
      if (values.length !== 2) fail(line, 'Укажите ширину и высоту поля.');
      dimensions(x, y, line);
      field = { width: x, height: y, cells: [] };
    } else if (!hasRobot) {
      if (values.length !== 2) fail(line, 'Укажите координаты Робота.');
      position(field, x, y, line);
      field.x = x || 0;
      field.y = y || 0;
      hasRobot = true;
    } else {
      if (values.length < 6 || values.length > 9) fail(line, 'В записи клетки должно быть от 6 до 9 значений.');
      const [, , walls, paint, rad, temp, top = '$', bottom = '$', mark = '0'] = values;
      if (!/^[01]$/.test(paint) || !/^[01]$/.test(mark)) fail(line, 'Закраска и метка задаются числами 0 или 1.');
      append(field, seen, {
        x, y, walls: number(walls), painted: paint === '1', mark: mark === '1',
        temperature: number(temp, true), radiation: number(rad, true),
        top: top === '$' ? '' : top, bottom: bottom === '$' ? '' : bottom
      }, line);
    }
  }
  if (!field) fail(0, 'В файле .fil нет размеров поля.');
  if (!hasRobot) fail(0, 'В файле .fil нет координат Робота.');
  return ordered(field);
}

function serializeField(input) {
  const { width, height, x, y, cells } = normalizeField(input);
  const lines = [
    '; Field Size: x, y', width + ' ' + height,
    '; Robot position: x, y', x + ' ' + y,
    '; x y Wall Color Radiation Temperature Symbol Symbol1 Point'
  ];
  for (const c of cells) {
    const values = [c.x, c.y, c.walls, Number(c.painted), c.radiation, c.temperature, c.top || '$', c.bottom || '$'];
    if (c.mark) values.push(1);
    lines.push(values.join(' '));
  }
  lines.push('; End Of File', '');
  return lines.join('\n');
}

module.exports = { parseField, serializeField, normalizeField, emptyField };
