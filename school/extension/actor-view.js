'use strict';

const symbols = {
  run: 'M7 4L20 12L7 20Z',
  stop: 'M5 5H19V19H5Z',
  reset: 'M3 10A9 9 0 1 1 5 18M3 4V10H9',
  wall: 'M3 3H21V21H3ZM3 9H21M3 15H21M12 3V9M8 9V15M16 9V15M12 15V21',
  robot: 'M12 5V2M9 2H15M3 9Q3 5 7 5H17Q21 5 21 9V16Q21 20 17 20H7Q3 20 3 16ZM8 11V13M16 11V13M10 16H14',
  paint: 'M7 2L14 9M3 12L11 4L19 12L11 20ZM4 12H18M20 15Q16 21 20 21Q24 21 20 15Z',
  cell: 'M3 3H21V21H3ZM8 11H12V17M9 17H15M12 7V7.5',
  undo: 'M9 4L3 10L9 16M4 10H15Q21 10 21 16V19',
  redo: 'M15 4L21 10L15 16M20 10H9Q3 10 3 16V19',
  new: 'M13 20H5V3H14L19 8V12M14 3V8H19M18 14V22M14 18H22',
  open: 'M3 19V5H10L12 8H21V11M3 19L6 11H22L19 19Z',
  save: 'M3 3H16L21 8V21H3ZM8 3V9H15V3M8 21V14H16V21',
  saveAs: 'M10 21H3V3H16L21 8V11M8 3V9H15V3M12 21L13 17L19 11L22 14L16 20Z',
  axes: 'M3 17H22M18 13L22 17L18 21M7 21V2M3 6L7 2L11 6M13 8V10M14 17V19',
  remote: 'M12 2V22M2 12H22M8 6L12 2L16 6M8 18L12 22L16 18M6 8L2 12L6 16M18 8L22 12L18 16',
  left: 'M4 12H20M11 5L4 12L11 19',
  right: 'M4 12H20M13 5L20 12L13 19',
  up: 'M12 4V20M5 11L12 4L19 11',
  down: 'M12 4V20M5 13L12 20L19 13',
  smaller: 'M5 12H19',
  larger: 'M5 12H19M12 5V19',
  fit: 'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15',
  prev: 'M5 5V19M18 5L8 12L18 19Z',
  next: 'M19 5V19M6 5L16 12L6 19Z',
  pause: 'M6 4H10V20H6ZM14 4H18V20H14Z',
};

function renderActors(webview, extensionUri, vscode, nonce) {
  if (typeof nonce !== 'string' || !/^[\w+/=-]+$/.test(nonce)) throw Error('A webview nonce is required.');
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const asset = name => escape(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, name)));
  const icon = key => `<svg aria-hidden="true" class="i-${key}" viewBox="0 0 24 24"><path d="${symbols[key]}"/></svg>`;
  const button = (id, title, content = icon(id), extra = '') =>
    `<button type="button" id="${id}" title="${title}" aria-label="${title}" ${extra}>${content}</button>`;
  const tool = (id, title) => button(id, title, icon(id), `data-tool="${id}" aria-pressed="${id === 'wall'}"`);
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${escape(webview.cspSource)}; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Исполнители КуМир</title>
  <link rel="stylesheet" href="${asset('actor.css')}">
  <script nonce="${nonce}" src="${asset('actor-client.js')}" defer></script>
</head>
<body>
  <header>
    <select id="actor" aria-label="Исполнитель" title="Выбрать исполнителя">
      <option value="robot">Робот</option>
      <option value="turtle">Черепаха</option>
      <option value="draftsman">Чертёжник</option>
    </select>
    ${button('run', 'Запустить программу', icon('run') + icon('stop') + '<span>Пуск</span>')}
    ${button('reset', 'Вернуться к начальному состоянию')}
  </header>
  <div id="files" role="group" aria-label="Файл обстановки Робота">
    <span id="name">Без имени</span>
    ${button('new', 'Новое поле')}
    ${button('open', 'Открыть поле из файла .fil')}
    ${button('save', 'Сохранить поле в файл .fil (Ctrl+S)')}
    ${button('saveAs', 'Сохранить поле как…')}
  </div>
  <div id="tools" role="group" aria-label="Изменить начальное поле">
    ${tool('wall', 'Поставить или убрать стену на границе клеток')}
    ${tool('robot', 'Переместить Робота в клетку')}
    ${tool('paint', 'Закрасить клетку или убрать закраску')}
    ${tool('cell', 'Изменить свойства клетки')}
    <span class="space"></span>
    ${button('undo', 'Отменить изменение (Ctrl+Z)')}
    ${button('redo', 'Повторить изменение (Ctrl+Y)')}
    ${button('size', 'Изменить размер поля', '10 × 8')}
  </div>
  <div id="pad" role="group" aria-label="Пульт Робота" hidden>
    <span id="manual" role="status">Пульт</span>
    ${button('left', 'Шаг влево (←)')}
    ${button('up', 'Шаг вверх (↑)')}
    ${button('down', 'Шаг вниз (↓)')}
    ${button('right', 'Шаг вправо (→)')}
    ${button('fill', 'Закрасить клетку под Роботом', icon('paint'))}
  </div>
  <div id="stage">
    <canvas id="board" tabindex="0" aria-label="Поле Робота"></canvas>
  </div>
  <div id="status">
    <output id="position"></output>
    ${button('remote', 'Открыть пульт Робота', icon('remote'), 'aria-pressed="false"')}
    ${button('axes', 'Показать или скрыть оси', icon('axes'), 'aria-pressed="true" hidden')}
    ${button('smaller', 'Уменьшить масштаб')}
    ${button('fit', 'Показать целиком')}
    ${button('larger', 'Увеличить масштаб')}
  </div>
  <div id="review" hidden>
    ${button('prev', 'Предыдущий шаг')}
    ${button('play', 'Воспроизвести шаги', icon('run') + icon('pause'))}
    ${button('next', 'Следующий шаг')}
    <input id="step" type="range" min="0" value="0" aria-label="Шаг программы">
    <output id="counter"></output>
  </div>
  <div id="message" role="status" hidden></div>
  <dialog aria-labelledby="heading">
    <h2 id="heading"></h2>
    <div id="dimensions" class="inputs">
      <label>Столбцов<input id="width" type="number" required min="1" max="100"></label>
      <label>Строк<input id="height" type="number" required min="1" max="100"></label>
    </div>
    <div id="properties" class="inputs">
      <label>Сверху<input id="top" type="text" maxlength="2"></label>
      <label>Снизу<input id="bottom" type="text" maxlength="2"></label>
      <label>Температура<input id="temperature" inputmode="decimal" required></label>
      <label>Радиация<input id="radiation" inputmode="decimal" required></label>
      <label><input id="mark" type="checkbox">Метка</label>
      <label><input id="painted" type="checkbox">Закраска</label>
    </div>
    <div id="warning" role="alert"></div>
    <footer>${button('cancel', 'Отмена', 'Отмена')}${button('apply', 'Применить', 'Применить')}</footer>
  </dialog>
</body>
</html>`;
}

module.exports = { renderActors };
