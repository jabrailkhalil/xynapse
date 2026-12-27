'use strict';

(() => {
  const vscode = acquireVsCodeApi();
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

  function select(tab, focus) {
    for (const item of tabs) {
      const active = item === tab;
      item.tabIndex = active ? 0 : -1;
      item.setAttribute('aria-selected', String(active));
      document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
    }
    vscode.setState({ language: tab.dataset.language });
    if (focus) tab.focus();
  }

  const savedLanguage = vscode.getState()?.language;
  const saved = tabs.find(item => item.dataset.language === savedLanguage);
  if (saved) select(saved, false);

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let next;
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          next = (index + 1) % tabs.length;
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
          next = (index + tabs.length - 1) % tabs.length;
          break;
        case 'Home':
          next = 0;
          break;
        case 'End':
          next = tabs.length - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      select(tabs[next], true);
    });
  });

  for (const button of document.querySelectorAll('[data-lesson]')) {
    button.addEventListener('click', () => {
      vscode.postMessage({ type: 'lesson', id: button.dataset.lesson });
    });
  }
  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => {
      vscode.postMessage({ type: button.dataset.action });
    });
  }
})();
