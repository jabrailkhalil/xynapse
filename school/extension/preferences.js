'use strict';

const os = require('node:os');

// The language services and the school extension share this decision in one
// local extension host. Do not turn off a running server in the middle of an edit.
function lowMemory(mem = os.totalmem(), cores = os.availableParallelism()) {
  return mem <= 6 * 1024 ** 3 || cores <= 2;
}
function resolveMode(mode) {
  return mode === 'auto' ? lowMemory() : mode === 'on';
}
let initialMode;
function economy(vscode) {
  initialMode ??= resolveMode(vscode.workspace.getConfiguration('xynapseLight').get('economy', 'auto'));
  return initialMode;
}

async function showSettings(vscode) {
  const { window, workspace, ConfigurationTarget } = vscode;
  const settings = workspace.getConfiguration();
  const mode = settings.get('xynapseLight.economy', 'auto');
  const current = resolveMode(mode);
  const options = [];
  const toggle = (key, label, description, picked = settings.get(key), value = enabled => enabled) => {
    options.push({ key, label, description, picked: !!picked, value });
  };
  toggle('xynapseLight.economy', 'Экономный режим',
    (mode === 'auto' ? 'Авто · ' : '') + 'Меньше фоновых процессов после перезапуска окна',
    current, enabled => enabled ? 'on' : 'off');
  toggle('xynapseLight.colorIndents', 'Цветные отступы', 'Для вложенных блоков кода');
  toggle('editor.bracketPairColorization.enabled', 'Цветные скобки', 'Парные скобки одного цвета');
  toggle('xynapseLight.inlineErrors', 'Показывать ошибку в строке', 'Первое сообщение справа от кода');
  toggle('editor.snippetSuggestions', 'Шаблоны кода', 'Ctrl+Пробел',
    settings.get('editor.snippetSuggestions') !== 'none', enabled => enabled ? 'inline' : 'none');
  const quick = settings.get('editor.quickSuggestions');
  toggle('editor.quickSuggestions', 'Подсказки при наборе', 'Список дополнений кода',
    quick === true || quick?.other === true || quick?.other === 'on',
    enabled => ({ ...(typeof quick === 'object' ? quick : { strings: 'off', comments: 'off' }),
      other: enabled ? 'on' : 'off' }));
  toggle('xynapseLight.liveDiagnostics', 'Проверять синтаксис Python и КуМир',
    'В экономном режиме только при сохранении');
  toggle('xynapseLight.kumir.full', 'Всегда открывать полный КуМир 2',
    'Кнопка «Запустить» откроет программу в исходной среде. Там нажмите F9');
  toggle('xynapseLight.python.allowOnlinePackages', 'Библиотеки Python из PyPI',
    'Локальные файлы .whl доступны и без сети');
  const selected = await window.showQuickPick(options, {
    canPickMany: true, title: 'Настройки Light', placeHolder: 'Отметьте нужные функции и нажмите ОК. Esc — отменить'
  });
  if (!selected) return;
  const enabled = new Set(selected.map(item => item.key));
  const changes = options.filter(item => enabled.has(item.key) !== item.picked);
  const applied = [];
  try {
    for (const { key, value } of changes) {
      const old = settings.inspect(key)?.globalValue;
      await settings.update(key, value(enabled.has(key)), ConfigurationTarget.Global);
      applied.push({ key, old });
    }
  } catch (error) {
    for (const { key, old } of applied.reverse()) {
      await settings.update(key, old, ConfigurationTarget.Global).catch(() => {});
    }
    throw Error('Не удалось сохранить настройки Light. ' + error.message);
  }
  if (changes.some(item => item.key === 'xynapseLight.economy') &&
      enabled.has('xynapseLight.economy') !== economy(vscode)) {
    const reload = 'Перезагрузить окно';
    const answer = await window.showInformationMessage('Режим изменится при следующем открытии окна.', reload);
    if (answer === reload) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
}
module.exports = { lowMemory, economy, showSettings };
