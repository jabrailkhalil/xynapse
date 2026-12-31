'use strict';

(() => {
  const vscode = acquireVsCodeApi();
  const $ = id => document.getElementById(id);
  const board = $('board');
  const ctx = board.getContext('2d');
  const dialog = document.querySelector('dialog');
  const modes = Array.from(document.querySelectorAll('[data-tool]'));
  let documentId;
  const post = (type, data) => {
    if (type === 'ready') vscode.postMessage({ type });
    else if (Number.isInteger(documentId)) vscode.postMessage({ type, documentId, ...data });
  };
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const key = (x, y) => 100 * y + x;
  const indexed = field => new Map(field.cells.map(cell => [key(cell.x, cell.y), cell]));
  const robot = () => actor === 'robot';
  const editable = () => robot() && !running && !result && !manual;
  const empty = (x, y) => ({ x, y, walls: 0, painted: false, mark: false, top: '', bottom: '', radiation: 0, temperature: 0 });
  const undo = [], redo = [];
  let field = { width: 10, height: 8, x: 5, y: 4, cells: [] };
  let cells = indexed(field), actor = 'robot', file = '', running = false, dirty = false;
  let result, trace = [], index = 0, clock, frame, manual;
  let tool = 'wall', drag, hover, cursor = { x: 0, y: 0 }, editing;
  let zoom = 1, panX = 0, panY = 0, axes = true, geo;
  let bounds, width, height, ink, accent, paper, alert;
  const fmt = n => Number(n.toFixed(2)).toLocaleString('ru', { maximumFractionDigits: 2 });
  const xy = (x, y) => 'x ' + fmt(x) + '    y ' + fmt(y);
  const inField = (x, y) => x >= 0 && y >= 0 && x < field.width && y < field.height;

  function draw() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function path(points, color, weight, fill = false) {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    if (fill) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
  }

  function dot(x, y, r, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function paint() {
    frame = null;
    width = board.clientWidth;
    height = board.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (board.width !== w || board.height !== h) {
      board.width = w;
      board.height = h;
    }
    const style = getComputedStyle(document.body);
    ink = style.color;
    paper = style.getPropertyValue('--paper').trim();
    accent = style.getPropertyValue('--accent').trim();
    alert = style.getPropertyValue('--alert').trim();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (robot()) drawField();
    else drawPicture();
    $('smaller').disabled = zoom <= (robot() ? 1 : .125);
    $('larger').disabled = zoom >= 64;
  }

  // Index both ends of each internal wall. Files in the wild often store
  // a partition on only one side of a cell.
  const sides = [[-1, 0, 1, 2], [1, 0, 2, 1], [0, 1, 4, 8], [0, -1, 8, 4]];
  function wall(x, y, bit, color, thickness) {
    const { s, left, top } = geo;
    const px = left + s * (x + (bit === 2 ? 1 : 0));
    const py = top + s * (y + (bit === 4 ? 1 : 0));
    path([px, py, px + (bit > 2 ? s : 0), py + (bit < 4 ? s : 0)], color, thickness);
  }

  function drawField() {
    const end = index === trace.length && result?.field;
    const model = end || field;
    const s = Math.min((width - 16) / model.width, (height - 16) / model.height) * zoom;
    if (s <= 0) return;
    const w = s * model.width, h = s * model.height;
    const dx = Math.max(0, (w - width + 16) / 2), dy = Math.max(0, (h - height + 16) / 2);
    panX = clamp(panX, -dx, dx);
    panY = clamp(panY, -dy, dy);
    const left = (width - w) / 2 + panX, top = (height - h) / 2 + panY;
    geo = { left, top, s };
    const thickness = clamp(.1 * s, 1.6, 4);
    const last = !end && trace[index - 1];
    const rx = manual?.x ?? (last ? last[0] : model.x);
    const ry = manual?.y ?? (last ? last[1] : model.y);
    const items = end ? model.cells : cells.values();
    const painted = manual?.painted || new Set();
    if (!end) {
      for (let i = 0; i < index; i++) {
        const [x, y, paint] = trace[i];
        if (paint) painted.add(key(x, y));
      }
    }
    function fill(x, y) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = .38;
      ctx.fillRect(left + x * s, top + y * s, s, s);
      ctx.globalAlpha = 1;
    }
    for (const id of painted) fill(id % 100, Math.floor(id / 100));
    ctx.globalAlpha = .23;
    ctx.beginPath();
    for (let x = 1; x < model.width; x++) {
      ctx.moveTo(left + x * s, top);
      ctx.lineTo(left + x * s, top + h);
    }
    for (let y = 1; y < model.height; y++) {
      ctx.moveTo(left, top + y * s);
      ctx.lineTo(left + w, top + y * s);
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    for (const cell of items) {
      const { x, y, walls, mark, temperature, radiation } = cell;
      const px = left + x * s, py = top + y * s;
      if (px > width || py > height || px + s < 0 || py + s < 0) continue;
      if (cell.painted && !painted.has(key(x, y))) fill(x, y);
      for (const [, , bit] of sides) if (walls & bit) wall(x, y, bit, ink, thickness);
      if (mark) dot(px + .78 * s, py + .77 * s, .10 * s, alert);
      if (temperature || radiation) dot(px + .8 * s, py + .2 * s, .06 * s, accent);
      if (s >= 15 && (cell.top || cell.bottom)) {
        ctx.fillStyle = ink;
        ctx.font = '600 ' + Math.min(26, .39 * s) + 'px sans-serif';
        ctx.fillText(cell.top || '', px + .24 * s, py + .29 * s);
        ctx.fillText(cell.bottom || '', px + .24 * s, py + .73 * s);
      }
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = thickness;
    ctx.strokeRect(left, top, w, h);
    const x = left + s * (rx + .5), y = top + s * (ry + .5);
    // A small face stays recognisable at narrow sidebar widths.
    const r = Math.min(42, s * .36);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(x - r, y - r * .72, 2 * r, 1.55 * r, .44 * r);
    ctx.fill();
    dot(x, y - .93 * r, r * .16, accent);
    if (s > 9) {
      dot(x - .39 * r, y - .03 * r, .19 * r, paper);
      dot(x + .39 * r, y - .03 * r, .19 * r, paper);
    }
    const focus = hover || (board.matches(':focus-visible') ? cursor : null);
    if (focus && editable() && inField(focus.x, focus.y)) {
      if (tool === 'wall' && focus.bit) wall(focus.x, focus.y, focus.bit, accent, thickness + 1);
      else {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(left + focus.x * s, top + focus.y * s, s, s);
      }
    }
    $('position').textContent = focus && editable() ? xy(focus.x, focus.y) : xy(rx, ry);
  }

  function prepareDrawing() {
    const paths = result?.paths || [], labels = result?.labels || [];
    let xmin = 0, xmax = 0, ymin = 0, ymax = 0;
    function include(x, y) {
      xmin = Math.min(xmin, x);
      xmax = Math.max(xmax, x);
      ymin = Math.min(ymin, y);
      ymax = Math.max(ymax, y);
    }
    // Labels carry the number of paths already traversed. Maintain their
    // order even when several labels are written at the same position.
    trace = [];
    let label = 0;
    for (let i = 0; i <= paths.length; i++) {
      while (label < labels.length && (labels[label][6] ?? paths.length) <= i) {
        const item = labels[label++];
        const [x, y, w] = item;
        include(x, y);
        include(x + w, y + w / Math.max(1, item[3].length));
        trace.push(item);
      }
      if (i === paths.length) break;
      const [x, y, u, v] = paths[i];
      include(x, y);
      include(u, v);
      trace.push(paths[i]);
    }
    if (result) include(result.x, result.y);
    if (xmax === xmin && ymax === ymin) { xmin = ymin = -5; xmax = ymax = 5; }
    bounds = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2, w: xmax - xmin, h: ymax - ymin };
  }

  function drawAxes(cx, cy, s) {
    const unit = 10 ** Math.floor(Math.log10(42 / s));
    const step = [1, 2, 5, 10].find(n => n * unit * s >= 42) * unit;
    const pixels = step * s;
    const ox = clamp(cx, 14, width - 14), oy = clamp(cy, 12, height - 14);
    ctx.font = '10px sans-serif';
    ctx.fillStyle = ink;
    function grid(horizontal) {
      const offset = horizontal ? cy : cx;
      const end = horizontal ? height : width;
      const first = Math.ceil(-offset / pixels);
      for (let i = first; i * pixels + offset < end && i < first + 500; i++) {
        const p = offset + i * pixels;
        ctx.globalAlpha = i === 0 ? .45 : .11;
        path(horizontal ? [0, p, width, p] : [p, 0, p, height], ink, 1);
        ctx.globalAlpha = .73;
        if (i && p > 14 && p < end - 17) {
          const value = Number(((horizontal ? -i : i) * step).toPrecision(5));
          ctx.fillText(String(value), horizontal ? ox - 10 : p, horizontal ? p : oy + 10, 34);
        }
      }
    }
    grid(true);
    grid(false);
    ctx.globalAlpha = 1;
    ctx.fillText('x', width - 8, oy - 8);
    ctx.fillText('y', ox + 10, 9);
  }

  function drawPicture() {
    if (!bounds) return;
    const s = zoom * Math.min((width - 52) / bounds.w, (height - 52) / bounds.h);
    if (!(s > 0 && Number.isFinite(s))) return;
    const cx = width / 2 - bounds.x * s + panX;
    const cy = height / 2 + bounds.y * s + panY;
    if (axes) drawAxes(cx, cy, s);
    let x = 0, y = 0, angle = actor === 'turtle' ? 90 : 0;
    for (let i = 0; i < index; i++) {
      const [a, b, c, d, color] = trace[i];
      const px = cx + a * s, py = cy - b * s;
      const stroke = color === '#000000' ? ink : color;
      if (typeof d === 'string') {
        // Writing advances the draftsman's pen by the label width.
        x = a + c; y = b;
        if (!d || !stroke) continue;
        const size = clamp(Math.abs(c * s) / (.6 * d.length), 1, 240);
        ctx.font = size + 'px sans-serif';
        ctx.fillStyle = stroke;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(d, px, py, Math.abs(c * s));
      } else {
        x = c; y = d;
        if (color) path([px, py, cx + c * s, cy - d * s], stroke, 2);
        if (a !== c || b !== d) angle = Math.atan2(d - b, c - a) * 180 / Math.PI;
      }
    }
    if (result && index === trace.length) {
      x = result.x ?? x;
      y = result.y ?? y;
      angle = result.angle ?? angle;
    }
    ctx.save();
    ctx.translate(cx + x * s, cy - y * s);
    if (actor === 'turtle') {
      ctx.rotate(-angle * Math.PI / 180);
      for (const u of [-4, 4]) for (const v of [-6, 6]) dot(u, v, 2, accent);
      dot(9, 0, 3.4, accent);
      dot(0, 0, 6.8, paper);
      dot(0, 0, 5.7, accent);
      path([-3, -3, 2, 0, -3, 3], paper, 1.3);
    } else {
      dot(0, 0, 4.5, paper);
      dot(0, 0, 3, accent);
      path([2, -4, 11, -13, 15, -9, 6, 0], accent, 1.8, true);
    }
    ctx.restore();
    $('position').textContent = xy(x, y) + (actor === 'turtle' ? '   ' + fmt(angle) + '°' : '');
  }

  function fit() {
    zoom = 1;
    panX = panY = 0;
    draw();
  }

  function magnify(factor) {
    const old = zoom;
    zoom = clamp(old * factor, robot() ? 1 : .125, 64);
    panX *= zoom / old;
    panY *= zoom / old;
    draw();
  }

  function describe(button, title) {
    button.title = title;
    button.setAttribute('aria-label', title);
  }

  function stopPlayback() {
    clearInterval(clock);
    clock = undefined;
    $('play').classList.remove('running');
    describe($('play'), 'Воспроизвести шаги');
  }

  function review(n, notify = true) {
    index = clamp(n, 0, trace.length);
    $('step').max = trace.length;
    $('step').value = index;
    $('counter').textContent = index + ' / ' + trace.length;
    $('prev').disabled = index === 0;
    $('next').disabled = index === trace.length;
    if (index === trace.length) stopPlayback();
    const line = trace[index - 1]?.[robot() ? 3 : 5];
    if (notify && Number.isInteger(line) && line > 0) post('line', { line });
    draw();
  }

  function sync() {
    $('actor').value = actor;
    $('actor').disabled = running;
    $('run').classList.toggle('running', running);
    $('run').querySelector('span').textContent = running ? 'Стоп' : 'Пуск';
    describe($('run'), running ? 'Остановить программу' : 'Запустить программу');
    $('reset').disabled = running || (!result && !manual);
    $('files').hidden = $('remote').hidden = !robot();
    $('remote').disabled = running || !!result;
    $('remote').setAttribute('aria-pressed', String(!!manual));
    describe($('remote'), manual ? 'Закрыть пульт и вернуться к начальному полю' : 'Открыть пульт Робота');
    $('pad').hidden = !manual;
    $('tools').hidden = !robot() || !!manual || !!result;
    $('axes').hidden = robot();
    const title = (file || 'Без имени') + (dirty ? ' *' : '');
    $('name').textContent = title;
    $('name').title = title;
    $('size').textContent = field.width + ' × ' + field.height;
    for (const button of document.querySelectorAll('#files button')) button.disabled = running;
    for (const button of document.querySelectorAll('#tools button')) button.disabled = !editable();
    $('undo').disabled = !editable() || !undo.length;
    $('redo').disabled = !editable() || !redo.length;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    $('review').hidden = !trace.length || running;
    const message = [result?.error, result?.truncated && 'Показана только часть шагов.'].filter(Boolean).join('\n');
    $('message').textContent = message;
    $('message').hidden = !message;
    board.classList.toggle('pan', !editable());
    describe(board, manual ? 'Стрелки — шаг Робота, пробел — закрасить, Esc — закрыть пульт.'
      : editable() ? $(tool).title + '. Стрелки и Enter, для стены — Shift со стрелкой. Shift и мышь — сдвинуть поле.'
      : robot() ? 'Результат. Нажмите сброс, чтобы редактировать поле.' : 'Чертёж. Перетащите, чтобы переместить.');
    draw();
  }

  function receive(state) {
    stopPlayback();
    if (dialog.open) dialog.close();
    manual = hover = drag = undefined;
    const next = state.field || field;
    const switched = documentId !== state.documentId;
    documentId = state.documentId;
    if (switched) tool = 'wall';
    if (switched || state.actor !== actor || state.result !== result || next.width !== field.width || next.height !== field.height) fit();
    const previous = cells;
    cells = indexed(next);
    if (switched || next.width !== field.width || next.height !== field.height || next.x !== field.x || next.y !== field.y ||
        cells.size !== previous.size || next.cells.some(cell => {
          const before = previous.get(key(cell.x, cell.y));
          return !before || Object.keys(cell).some(k => cell[k] !== before[k]);
        })) {
      undo.length = redo.length = 0;
    }
    field = next;
    actor = state.actor;
    result = state.result;
    file = state.name;
    dirty = state.dirty;
    running = state.running;
    cursor = { x: field.x, y: field.y };
    if (robot()) trace = result?.steps || [];
    else prepareDrawing();
    review(trace.length, false);
    sync();
  }

  function commit(previous) {
    undo.push(previous);
    // The arrays share unmodified cells. Limit history on very large fields.
    const limit = Math.min(80, Math.ceil(200000 / Math.max(1, cells.size)));
    if (undo.length > limit) undo.splice(0, undo.length - limit);
    redo.length = 0;
    field = { ...field, cells: Array.from(cells.values()) };
    dirty = true;
    sync();
    post('change', { field });
  }

  function restore(from, to) {
    if (!editable() || drag || !from.length) return;
    to.push(field);
    field = from.pop();
    cursor = { x: field.x, y: field.y };
    cells = indexed(field);
    dirty = true;
    fit();
    sync();
    post('change', { field });
  }

  function store(cell) {
    const { x, y, walls, painted, mark, top, bottom, temperature, radiation } = cell;
    if (walls || painted || mark || top || bottom || temperature || radiation) cells.set(key(x, y), cell);
    else cells.delete(key(x, y));
  }

  const lookup = (x, y) => cells.get(key(x, y)) || empty(x, y);

  // The manual controls operate on a disposable overlay. The student's
  // starting field, undo history, program and saved file stay untouched.
  function remote(open) {
    manual = open ? { x: field.x, y: field.y, painted: new Set() } : null;
    $('manual').textContent = 'Пульт';
    $('manual').classList.remove('blocked');
    hover = null;
    fit();
    sync();
    if (open) board.focus({ preventScroll: true });
  }

  function move(direction) {
    if (!manual) return;
    const { x, y } = manual;
    let blocked = false;
    if (direction === 'fill') manual.painted.add(key(x, y));
    else {
      const [dx, dy, bit, opposite] = sides[direction];
      blocked = !inField(x + dx, y + dy) || !!(lookup(x, y).walls & bit) ||
        !!(lookup(x + dx, y + dy).walls & opposite);
      if (!blocked) {
        manual.x += dx;
        manual.y += dy;
      }
    }
    $('manual').textContent = blocked ? 'Стена' : 'Пульт';
    $('manual').classList.toggle('blocked', blocked);
    draw();
  }

  function beginDialog(point) {
    editing = point;
    $('dimensions').hidden = !!point;
    $('properties').hidden = !point;
    $('warning').textContent = '';
    if (point) {
      const cell = lookup(point.x, point.y);
      $('heading').textContent = 'Клетка (' + point.x + ', ' + point.y + ')';
      for (const id of ['top', 'bottom', 'temperature', 'radiation']) $(id).value = cell[id] ?? '';
      for (const id of ['painted', 'mark']) $(id).checked = !!cell[id];
    } else {
      $('heading').textContent = 'Размер поля';
      $('width').value = field.width;
      $('height').value = field.height;
    }
    dialog.showModal();
    $(point ? 'top' : 'width').select();
  }

  function apply() {
    if (!editable()) return;
    const previous = field;
    if (editing) {
      const { x, y } = editing;
      const cell = { ...lookup(x, y) };
      for (const id of ['top', 'bottom']) {
        const value = $(id).value;
        if (value.length > 1 || /[$\s\p{C}\uFFFD]/u.test(value)) {
          $('warning').textContent = 'Введите один видимый знак, кроме «$», или оставьте поле пустым.';
          return $(id).focus();
        }
        cell[id] = value;
      }
      for (const id of ['temperature', 'radiation']) {
        const input = $(id).value.trim().replace(',', '.');
        const min = id === 'temperature' ? -273 : 0;
        const value = Number(input);
        if (!input || !Number.isFinite(Math.fround(value)) || value < min) {
          $('warning').textContent = 'Введите число не меньше ' + min + '.';
          return $(id).focus();
        }
        cell[id] = value;
      }
      for (const id of ['painted', 'mark']) cell[id] = $(id).checked;
      const old = lookup(x, y);
      if (Object.keys(cell).every(k => cell[k] === old[k])) return dialog.close();
      store(cell);
    } else {
      const w = $('width').valueAsNumber, h = $('height').valueAsNumber;
      if (![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 100)) {
        $('warning').textContent = 'Ширина и высота — целые числа от 1 до 100.';
        return;
      }
      if (w === field.width && h === field.height) return dialog.close();
      field = { width: w, height: h, x: Math.min(field.x, w - 1), y: Math.min(field.y, h - 1) };
      for (const [id, cell] of cells) if (!inField(cell.x, cell.y)) cells.delete(id);
      cursor = { x: field.x, y: field.y };
      fit();
    }
    dialog.close();
    commit(previous);
  }

  function hit(e) {
    if (!geo || !editable()) return;
    const { left, top, s } = geo;
    const rect = board.getBoundingClientRect();
    const u = (e.clientX - rect.left - left) / s, v = (e.clientY - rect.top - top) / s;
    const x = Math.floor(u), y = Math.floor(v);
    if (!inField(x, y)) return;
    const distances = [u - x, x + 1 - u, y + 1 - v, v - y];
    const side = sides[distances.indexOf(Math.min(...distances))];
    return { x, y, bit: side[2] };
  }

  function edit(point) {
    if (!point) return;
    const { x, y, bit } = point;
    if (!inField(x, y)) return;
    cursor = { x, y };
    if (tool === 'robot') {
      if (x === field.x && y === field.y) return;
      field = { ...field, x, y };
    } else if (tool === 'paint') {
      const cell = lookup(x, y);
      drag.on ??= !cell.painted;
      if (drag.on === cell.painted) return;
      store({ ...cell, painted: drag.on });
    } else if (tool === 'wall') {
      const [dx, dy, side, opposite] = sides.find(s => s[2] === bit) || sides[1];
      if (!inField(x + dx, y + dy)) return;
      const a = lookup(x, y), b = lookup(x + dx, y + dy);
      const visible = !!((a.walls & side) || (b.walls & opposite));
      drag.on ??= !visible;
      if (drag.on === visible) return;
      // Preserve single-sided .fil walls. Removing one boundary also clears
      // a duplicate on the opposite side, should the source file have one.
      store({ ...a, walls: drag.on ? a.walls | side : a.walls & ~side });
      if (!drag.on) store({ ...b, walls: b.walls & ~opposite });
    }
    drag.changed = true;
    draw();
  }

  function finish() {
    if (!drag) return;
    const { changed, previous } = drag;
    drag = null;
    if (changed) commit(previous);
  }

  board.addEventListener('pointerdown', e => {
    if (drag || e.button > 1 || !e.isPrimary) return;
    board.focus({ preventScroll: true });
    hover = hit(e);
    if (!editable() || e.shiftKey || e.button === 1 || !hover) {
      drag = { x: e.clientX - panX, y: e.clientY - panY, pan: true };
    } else {
      if (tool === 'cell') return beginDialog(hover);
      drag = { previous: field };
      edit(hover);
    }
    board.setPointerCapture(e.pointerId);
  });
  board.addEventListener('pointermove', e => {
    if (!e.isPrimary) return;
    if (drag?.pan) {
      panX = e.clientX - drag.x;
      panY = e.clientY - drag.y;
    } else {
      hover = hit(e);
      if (drag) edit(hover);
    }
    if (robot() || drag) draw();
  });
  board.addEventListener('pointerleave', () => { hover = undefined; draw(); });
  board.addEventListener('lostpointercapture', finish);
  board.addEventListener('pointerup', finish);
  board.addEventListener('pointercancel', finish);
  board.addEventListener('focus', draw);
  board.addEventListener('blur', draw);
  board.addEventListener('keydown', e => {
    if (!editable() || drag) return;
    hover = undefined;
    const direction = ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].indexOf(e.key);
    if (direction >= 0) {
      e.preventDefault();
      const [dx, dy, bit] = sides[direction];
      if (e.shiftKey && tool === 'wall') {
        drag = { previous: field };
        edit({ ...cursor, bit });
        finish();
      } else {
        cursor.x = clamp(cursor.x + dx, 0, field.width - 1);
        cursor.y = clamp(cursor.y + dy, 0, field.height - 1);
        draw();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (tool === 'cell') return beginDialog(cursor);
      drag = { previous: field };
      edit(cursor);
      finish();
    }
  });

  $('apply').onclick = apply;
  $('cancel').onclick = () => dialog.close();
  $('size').onclick = () => beginDialog(null);
  $('undo').onclick = () => restore(undo, redo);
  $('redo').onclick = () => restore(redo, undo);
  for (const button of modes) button.onclick = () => { tool = button.dataset.tool; sync(); };
  $('remote').onclick = () => remote(!manual);
  for (const [i, name] of ['left', 'right', 'down', 'up'].entries()) $(name).onclick = () => move(i);
  $('fill').onclick = () => move('fill');
  $('reset').onclick = () => {
    if (manual) return remote(true);
    stopPlayback();
    post('reset');
  };
  for (const type of ['new', 'open', 'save', 'saveAs']) {
    $(type).onclick = () => { stopPlayback(); post(type); };
  }
  $('actor').onchange = () => { stopPlayback(); post('select', { actor: $('actor').value }); };
  $('run').onclick = () => { stopPlayback(); post(running ? 'stop' : 'run'); };
  $('larger').onclick = () => magnify(1.5);
  $('smaller').onclick = () => magnify(1 / 1.5);
  $('fit').onclick = fit;
  $('axes').onclick = () => { axes = !axes; $('axes').setAttribute('aria-pressed', String(axes)); draw(); };
  $('next').onclick = () => { stopPlayback(); review(index + 1); };
  $('prev').onclick = () => { stopPlayback(); review(index - 1); };
  $('step').oninput = () => { stopPlayback(); review($('step').valueAsNumber); };
  $('play').onclick = () => {
    if (clock) return stopPlayback();
    if (index === trace.length) review(0);
    $('play').classList.add('running');
    describe($('play'), 'Приостановить просмотр');
    clock = setInterval(() => review(index + 1), 280);
  };
  document.addEventListener('keydown', e => {
    if (dialog.open) {
      if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); apply(); }
      return;
    }
    if (manual && e.target !== $('actor') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key === 'Escape') return remote(false);
      const direction = ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].indexOf(e.key);
      if (direction >= 0 || (e.key === ' ' && e.target === board)) {
        e.preventDefault();
        return move(direction >= 0 ? direction : 'fill');
      }
    }
    if (e.key === 'Escape') stopPlayback();
    if (!(e.ctrlKey || e.metaKey) || !robot() || running) return;
    const action = { KeyS: e.shiftKey ? 'saveAs' : 'save', KeyZ: e.shiftKey ? 'redo' : 'undo', KeyY: 'redo' }[e.code];
    if (action) { e.preventDefault(); $(action).click(); }
  });
  window.addEventListener('message', e => {
    if (e.data?.type === 'state') receive(e.data);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPlayback();
    else draw();
  });
  new ResizeObserver(draw).observe(board);
  new MutationObserver(draw).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  sync();
  post('ready');
})();
