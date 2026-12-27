'use strict';

const lessons = require('./lessons');

const languages = [
  ['python', 'Python', 'Py'],
  ['javascript', 'JavaScript', 'JS'],
  ['typescript', 'TypeScript', 'TS'],
  ['cpp', 'C++', 'C'],
  ['sql', 'SQL', 'database'],
  ['html', 'HTML + CSS', 'code'],
];

const icons = {
  open: '<path d="M6 3h7l5 5v13H6z M13 3v6h5 M9 13h6 M9 17h4"/>',
  openFolder: '<path d="M3 19V5h7l2 3h9v11z M3 11h18"/>',
  resume: '<path d="M3 4v5h5 M3 9a9 9 0 1 1 1 8 M12 7v5l3 2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2c-1.6 1-2 1.5-2 3 M12 17h.01"/>',
  launch: '<path d="M4 12h16 M14 6l6 6-6 6"/>',
  database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13a8 3 0 0 0 16 0v-13 M4 12a8 3 0 0 0 16 0"/>',
  code: '<path d="m7 6-5 6 5 6 M17 6l5 6-5 6 M14 4l-4 16"/>',
  play: '<path d="m6 4 13 8-13 8z"/>',
};

function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

function text(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const logo = `<svg class="logo" aria-hidden="true" viewBox="60 70 415 400" fill="currentColor">
  <path d="M123 129H163L204 205L265 129H306L221 235L277 337H238L198 263L138 337H97L182 233Z"/>
  <path d="M264 187H303L341 274L398 187H438L294 402H255L319 305Z"/>
</svg>`;

// A small orbital sketch. Inline shapes keep the page usable offline and in high contrast.
const orbit = `<svg class="orbit" aria-hidden="true" viewBox="0 0 260 126" fill="none">
  <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6 103C97 108 164 82 210 31" stroke-dasharray="2 7" opacity=".55"/>
    <path d="M63 92c34 7 76-5 104-20" stroke-width="1.5"/>
    <g transform="translate(181,59) rotate(45)" stroke-width="2">
      <path d="M-12 5Q-25 8-25 25L-9 17M12 5Q25 8 25 25L9 17" fill="currentColor" fill-opacity=".12"/>
      <path d="M-10 18Q-22-17 0-40Q22-17 10 18Z" fill="currentColor" fill-opacity=".16"/>
      <path d="M-10-25Q0-22 10-25M-12 10H12M-6 24L0 39L6 24"/>
      <circle cy="-9" r="6"/>
      <path d="M-6 0H6" opacity=".65"/>
    </g>
    <path d="M94 41v14m-7-7h14m-52 17v6m-3-3h6m162 21v10m-5-5h10M137 19v6m-3-3h6" stroke-width="1.6"/>
    <g transform="translate(66 53) rotate(-27)">
      <circle r="13" fill="currentColor" fill-opacity=".13" stroke-width="1.5"/>
      <path d="M-13-3c-19 2-13 7 13 7s32-5 13-7" stroke-width="1.5"/>
    </g>
    <circle cx="123" cy="75" r="2"/><circle cx="239" cy="56" r="1.6"/>
  </g>
</svg>`;

function lessonButton(lesson, index) {
  return `<button type="button" class="lesson" data-lesson="${text(lesson.id)}">
    <span class="number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
    <span class="lesson-body">
      <strong>${text(lesson.title)}</strong>
      <span class="description">${text(lesson.description)}</span>
    </span>
    <span class="launch"><span>Открыть</span>${icon('launch')}</span>
  </button>`;
}

function renderHome(webview, extensionUri, vscode, nonce) {
  if (!/^[\w+/=-]+$/.test(nonce) || typeof nonce !== 'string') {
    throw new Error('A script nonce is required for the Xynapse Light start page.');
  }
  const resource = file => text(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, file)));
  const tabs = languages.map(([id, title, badge], index) => `
    <button type="button" class="language" role="tab" data-language="${id}" id="tab-${id}"
      aria-selected="${index === 0}" aria-controls="panel-${id}" tabindex="${index === 0 ? 0 : -1}">
      <span class="badge" aria-hidden="true">${icons[badge] ? icon(badge) : badge}</span>
      ${title}
    </button>`);
  const panels = languages.map(([id], index) => `
    <section class="examples" role="tabpanel" id="panel-${id}" aria-labelledby="tab-${id}"${index ? ' hidden' : ''}>
      <div class="lessons">
        ${lessons.filter(lesson => lesson.language === id).map(lessonButton).join('\n')}
      </div>
      <p class="hint">
        ${icon('play')}<span>В редакторе нажми <kbd>Ctrl</kbd> + <kbd>F5</kbd> или кнопку <b>▷</b> справа вверху.
        ${id === 'html' ? 'Страница откроется в браузере.' :
          'Результат появится в терминале.'}</span>
      </p>
    </section>`);

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${text(webview.cspSource)}; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Xynapse Light</title>
  <link rel="stylesheet" href="${resource('home.css')}">
  <script nonce="${nonce}" src="${resource('home-client.js')}" defer></script>
</head>
<body>
  <div class="page">
    <header>
      <div class="brand">${logo}<span>Xynapse <em>Light</em></span></div>
      <nav aria-label="Действия с файлами">
        <button type="button" data-action="open">${icon('open')}Открыть файл</button>
        <button type="button" data-action="openFolder">${icon('openFolder')}Открыть папку</button>
        <button type="button" data-action="resume">${icon('resume')}Последний файл</button>
      </nav>
      <button type="button" class="help" data-action="help" aria-label="Справка" title="Справка">${icon('help')}</button>
    </header>
    <main>
      <div class="hero">
        <div>
          <h1>С чего начнём?</h1>
          <p>Выбери язык и открой задание в редакторе.</p>
        </div>
        ${orbit}
      </div>
      <div class="languages" role="tablist" aria-label="Языки программирования">
        ${tabs.join('')}
      </div>
      ${panels.join('')}
    </main>
  </div>
</body>
</html>`;
}

module.exports = { renderHome };
