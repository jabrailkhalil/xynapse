'use strict';

const vscode = require('vscode');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { workspace, window, languages, Range } = vscode;
const { tools, environment } = require('./runtime');
const binaries = tools(vscode.env.appRoot);
const root = path.join(vscode.env.appRoot, 'school');

const parse = [
  'import json, sys, warnings',
  'warnings.simplefilter("ignore")',
  'try:',
  '    compile(sys.stdin.read(), "<editor>", "exec", dont_inherit=True)',
  'except SyntaxError as e:',
  '    print(json.dumps([e.lineno or 1, e.offset or 1, e.msg, type(e).__name__]))'
].join('\n');

function tool(binary, args, source, done) {
  const child = execFile(binary, args, {
    cwd: root, env: environment(), timeout: 5000, windowsHide: true, maxBuffer: 2 * 1024 * 1024
  }, (error, output) => done(error ? '' : output));
  child.stdin.on('error', () => {}); // The child can exit before a large paste finishes.
  child.stdin.end(source, 'utf8');
  return child;
}

function syntaxMessage(message, type) {
  if (type === 'TabError') return 'В отступах смешаны пробелы и табуляция.';
  if (type === 'IndentationError') {
    if (message.startsWith('unexpected indent')) return 'Лишний отступ.';
    if (message.startsWith('expected an indented block')) return 'Ожидался блок с отступом.';
    return 'Неверный уровень отступа.';
  }
  if (message.startsWith("expected ':'")) return 'Ожидалось двоеточие.';
  if (message.startsWith('unterminated string') || message.startsWith('unterminated triple-quoted')) {
    return 'Незавершённая строка.';
  }
  if (message.includes('was never closed')) return 'Незакрытая скобка.';
  if (message.startsWith('unmatched') || message.startsWith('closing parenthesis')) return 'Несогласованные скобки.';
  if (message.startsWith('invalid syntax')) return 'Синтаксическая ошибка.';
  return message;
}

function diagnostics(context) {
  const collection = languages.createDiagnosticCollection('Xynapse Light');
  const saveOnly = require('./preferences').economy(vscode);
  const enabled = () => workspace.getConfiguration('xynapseLight').get('liveDiagnostics', true);
  let timer;
  let active;
  let savedDraft;
  function cancel() {
    clearTimeout(timer);
    active?.kill();
    active = undefined;
  }
  function queue(saved = false) {
    cancel();
    const doc = window.activeTextEditor?.document;
    if (!doc || !['python', 'kumir'].includes(doc.languageId) || !workspace.isTrusted ||
        !['file', 'untitled'].includes(doc.uri.scheme)) return;
    if (saveOnly && savedDraft?.uri === doc.uri.toString()) {
      saved = !doc.isDirty && Date.now() < savedDraft.until;
      savedDraft = undefined;
    }
    if (saveOnly && saved !== true && !doc.isDirty) return;
    collection.delete(doc.uri);
    if (!enabled() || (saveOnly && saved !== true)) return;
    const version = doc.version;
    timer = setTimeout(() => {
      if (doc.isClosed || doc.version !== version) return;
      if (doc.lineCount > 12000 || doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end) > 256 * 1024) return;
      const source = doc.getText();
      if (!source.trim()) return;
      // The submitted code is parsed in isolated mode, never imported or executed.
      const kumir = doc.languageId === 'kumir';
      const args = kumir ? [path.join(__dirname, 'kumir_runner.py'), '--check'] : ['-c', parse];
      const child = tool(binaries.python,
        ['-I', '-S', '-B', '-X', 'utf8', ...args], source, output => {
          if (active !== child || doc.isClosed || doc.version !== version || !output) return;
          let data;
          try { data = JSON.parse(output); } catch { return; }
          if (!Array.isArray(data) || data.length !== 4) return;
          const [line, col, message, type] = data;
          if (!Number.isInteger(line) || !Number.isInteger(col) || typeof message !== 'string') return;
          const row = doc.lineAt(Math.min(doc.lineCount - 1, Math.max(line - 1, 0)));
          const offset = Array.from(row.text).slice(0, Math.max(0, col - 1)).join('').length;
          const start = kumir ? row.firstNonWhitespaceCharacterIndex : Math.min(offset, Math.max(0, row.text.length - 1));
          const range = new Range(row.lineNumber, start, row.lineNumber, kumir ? row.text.length : Math.min(row.text.length, start + 1));
          const problem = new vscode.Diagnostic(range, syntaxMessage(message, type), vscode.DiagnosticSeverity.Error);
          if (!kumir) problem.code = type;
          problem.source = kumir ? 'КуМир' : 'Python';
          collection.set(doc.uri, [problem]);
        });
      active = child;
    }, 650);
  }

  context.subscriptions.push(collection, { dispose: cancel },
    window.onDidChangeActiveTextEditor(queue), workspace.onDidGrantWorkspaceTrust(queue),
    workspace.onDidSaveTextDocument(doc => {
      if (saveOnly && doc === window.activeTextEditor?.document) queue(true);
    }),
    workspace.onDidChangeConfiguration(event => {
      if (!event.affectsConfiguration('xynapseLight.liveDiagnostics')) return;
      cancel();
      collection.clear();
      queue();
    }),
    workspace.onDidChangeTextDocument(event => {
      if (event.contentChanges.length && event.document === window.activeTextEditor?.document) queue();
    }),
    workspace.onDidCloseTextDocument(doc => collection.delete(doc.uri)),
    languages.registerDocumentFormattingEditProvider({ language: 'cpp', scheme: 'file' }, {
      provideDocumentFormattingEdits(doc, options, token) {
        const input = doc.getText();
        if (!workspace.isTrusted || !input || input.length > 512 * 1024) return [];
        const version = doc.version;
        return new Promise(resolve => {
          const child = tool(binaries.format,
            ['--style={BasedOnStyle: LLVM, IndentWidth: ' + options.tabSize + ', SortIncludes: Never}'],
            input, output => {
              subscription.dispose();
              if (!output || token.isCancellationRequested || version !== doc.version) return resolve([]);
              const all = new Range(doc.positionAt(0), doc.positionAt(input.length));
              resolve([vscode.TextEdit.replace(all, output)]);
            });
          const subscription = token.onCancellationRequested(() => child.kill());
        });
      }
    }));
  queue();

  // First Save reserves a new filename and swaps the untitled tab. This does
  // not fire onDidSaveTextDocument. The active editor event may arrive later.
  const onSaved = uri => {
    if (!saveOnly || !uri || uri.scheme !== 'file') return;
    savedDraft = { uri: uri.toString(), until: Date.now() + 3000 };
    if (window.activeTextEditor?.document.uri.toString() === savedDraft.uri) queue();
  };
  // A manual check supersedes any unfinished preview for the same source.
  onSaved.native = (doc, issues) => {
    cancel();
    savedDraft = undefined;
    collection.set(doc.uri, issues.map(issue => {
      const row = doc.lineAt(Math.max(0, Math.min(doc.lineCount - 1, issue.line - 1)));
      const start = Math.min(row.text.length, Math.max(0, issue.start - 1));
      const end = Math.min(row.text.length, Math.max(start + 1, issue.end));
      const problem = new vscode.Diagnostic(new Range(row.lineNumber, start, row.lineNumber, end),
        issue.message, vscode.DiagnosticSeverity.Error);
      problem.source = 'КуМир 2';
      return problem;
    }));
  };
  return onSaved;
}

module.exports = { diagnostics };
