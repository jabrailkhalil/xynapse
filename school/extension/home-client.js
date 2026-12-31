'use strict';

(() => {
  const vscode = acquireVsCodeApi();
  window.addEventListener('wheel', event => {
    if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || !event.deltaY) return;
    event.preventDefault();
    vscode.postMessage({ type: 'zoom', delta: event.deltaY, mode: event.deltaMode });
  }, { passive: false });
  const languages = [...document.querySelectorAll('button[data-language]')];
  for (const [index, button] of languages.entries()) {
    button.addEventListener('click', () => {
      vscode.postMessage({ type: 'new', language: button.dataset.language });
    });
    button.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const count = languages.length;
      const next = {
        ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count,
        ArrowUp: (index + count - 1) % count, ArrowDown: (index + 1) % count,
        Home: 0, End: count - 1
      }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      languages[next].focus();
    });
  }
  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => vscode.postMessage({ type: button.dataset.action }));
  }
})();
