'use strict';

const vscode = require('vscode');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { workspace, window, languages, Range } = vscode;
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
    cwd: root, timeout: 5000, windowsHide: true, maxBuffer: 2 * 1024 * 1024
  }, (error, output) => done(error ? '' : output));
  child.stdin.on('error', () => {}); // The child can exit before a large paste finishes.
  child.stdin.end(source, 'utf8');
  return child;
}

function hint(message, type) {
  if (type === 'IndentationError') return 'Проверь отступы. Внутри блока добавь четыре пробела.';
  if (type === 'TabError') return 'Замени табуляцию пробелами. Важно, чтобы отступы были одинаковыми.';
  if (message.includes('expected ' + "':'")) return 'Добавь двоеточие в конце строки.';
  if (message.startsWith('unterminated string')) return 'Проверь, что у строки есть закрывающая кавычка.';
  if (message.includes('was never closed')) return 'Добавь закрывающую скобку.';
  if (message.startsWith('invalid syntax')) return 'Проверь запись выражения и знаки рядом с выделением.';
  return 'В этом месте Python не может разобрать программу.';
}

function diagnostics(context) {
  const collection = languages.createDiagnosticCollection('Python');
  let timer;
  let active;
  function cancel() {
    clearTimeout(timer);
    active?.kill();
    active = undefined;
  }
  function queue() {
    cancel();
    const doc = window.activeTextEditor?.document;
    if (!doc || doc.languageId !== 'python' || !workspace.isTrusted ||
        !['file', 'untitled'].includes(doc.uri.scheme)) return;
    collection.delete(doc.uri);
    const version = doc.version;
    timer = setTimeout(() => {
      if (doc.isClosed || doc.version !== version) return;
      const source = doc.getText();
      if (source.length > 256 * 1024) return;
      // The submitted code is parsed in isolated mode, never imported or executed.
      const child = tool(path.join(root, 'python', 'python.exe'),
        ['-I', '-S', '-B', '-X', 'utf8', '-c', parse], source, output => {
          if (active !== child || doc.isClosed || doc.version !== version || !output) return;
          let data;
          try { data = JSON.parse(output); } catch { return; }
          const [line, col, message, type] = data;
          const row = doc.lineAt(Math.min(doc.lineCount - 1, Math.max(line - 1, 0)));
          const offset = Array.from(row.text).slice(0, Math.max(0, col - 1)).join('').length;
          const start = Math.min(offset, Math.max(0, row.text.length - 1));
          const range = new Range(row.lineNumber, start, row.lineNumber, Math.min(row.text.length, start + 1));
          const problem = new vscode.Diagnostic(range, hint(message, type) + '\n' + message,
            vscode.DiagnosticSeverity.Error);
          problem.source = 'Python';
          collection.set(doc.uri, [problem]);
        });
      active = child;
    }, 500);
  }

  context.subscriptions.push(collection, { dispose: cancel },
    window.onDidChangeActiveTextEditor(queue), workspace.onDidGrantWorkspaceTrust(queue),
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
          const child = tool(path.join(root, 'cpp', 'bin', 'clang-format.exe'),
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
}

module.exports = { diagnostics };
