'use strict';

// Adapted from Indent Rainbow, Copyright (c) 2016 Hans Raaf (MIT, see NOTICE).
// Work only on a bounded viewport. Never fetch or tokenize a whole file here.
const { economy } = require('./preferences');
const colors = ['#6badff1c', '#58dbaa1c', '#f2bb501d', '#c089f821'];
const supported = new Set(['python', 'kumir', 'javascript', 'typescript', 'cpp', 'sql', 'html', 'css']);

function indentSpans(text, tabSize) {
  const size = Math.max(1, Math.min(16, Number(tabSize) || 4));
  const spans = [];
  let start = 0;
  for (let i = 0; i < text.length && spans.length < 16; i++) {
    if (text[i] !== ' ' && text[i] !== '\t') break;
    if (text[i] === '\t' || i - start + 1 >= size) {
      spans.push([spans.length % colors.length, start, i + 1]);
      start = i + 1;
    }
  }
  return spans;
}

function decorate(vscode, editor, bands, errorType, limit) {
  const { document: doc } = editor;
  if (doc.isClosed || !supported.has(doc.languageId) || !['file', 'untitled'].includes(doc.uri.scheme)) return;
  const rows = new Set();
  for (const { start, end } of editor.visibleRanges) {
    for (let i = start.line; i <= end.line && i < doc.lineCount && rows.size < limit; i++) rows.add(i);
    if (rows.size >= limit) break;
  }
  if (bands.length) {
    const ranges = bands.map(() => []);
    for (const row of rows) {
      const text = doc.lineAt(row).text;
      for (const [color, start, end] of indentSpans(text, editor.options.tabSize)) {
        ranges[color].push(new vscode.Range(row, start, row, end));
      }
    }
    bands.forEach((band, i) => editor.setDecorations(band, ranges[i]));
  }
  if (!errorType) return;
  const notes = [];
  for (const problem of vscode.languages.getDiagnostics(doc.uri)) {
    if (problem.severity !== vscode.DiagnosticSeverity.Error) continue;
    const row = problem.range.start.line;
    if (!rows.delete(row)) continue;
    const message = problem.message.split(/\r?\n/, 1)[0].trim();
    const line = doc.lineAt(row);
    if (!message || line.text.length > 200) continue;
    notes.push({
      range: new vscode.Range(line.range.end, line.range.end),
      renderOptions: { after: { contentText: message.length > 80 ? message.slice(0, 79) + '…' : message } }
    });
    if (notes.length >= 20) break;
  }
  editor.setDecorations(errorType, notes);
}

function activate(vscode, context) {
  const { window, workspace, languages } = vscode;
  const small = economy(vscode);
  let timer;
  let resources = [];
  function clear() {
    clearTimeout(timer);
    resources.forEach(item => item.dispose());
    resources = [];
  }
  function configure() {
    clear();
    const config = workspace.getConfiguration('xynapseLight');
    const showIndents = config.get('colorIndents', true);
    const showErrors = config.get('inlineErrors', true);
    if (!showIndents && !showErrors) return;
    const bands = showIndents ? colors.map(backgroundColor =>
      window.createTextEditorDecorationType({ backgroundColor })) : [];
    const errorType = showErrors ? window.createTextEditorDecorationType({
      after: { margin: '0 0 0 2em', color: new vscode.ThemeColor('editorError.foreground'), fontStyle: 'italic' }
    }) : undefined;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const editor of window.visibleTextEditors) {
          decorate(vscode, editor, bands, errorType, small ? 90 : 220);
        }
      }, small ? 220 : 95);
    }
    resources.push(...bands, window.onDidChangeVisibleTextEditors(schedule),
      window.onDidChangeTextEditorVisibleRanges(schedule),
      workspace.onDidChangeTextDocument(e => {
        if (e.contentChanges.length && window.visibleTextEditors.some(t => t.document === e.document)) schedule();
      }));
    if (bands.length) resources.push(window.onDidChangeTextEditorOptions(schedule));
    if (errorType) resources.push(errorType, languages.onDidChangeDiagnostics(schedule));
    schedule();
  }
  context.subscriptions.push({ dispose: clear }, workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('xynapseLight.colorIndents') ||
        event.affectsConfiguration('xynapseLight.inlineErrors')) configure();
  }));
  configure();
}
module.exports = { activate, indentSpans, decorate };
