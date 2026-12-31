'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { lowMemory, showSettings, economy } = require('../extension/preferences');
const { decorate, indentSpans } = require('../extension/decorations');

test('Auto saves memory on <= 6 GiB or <= 2 logical processors', () => {
  for (const [ram, cpu, small] of [[2, 8, true], [6, 4, true], [16, 2, true], [8, 4, false]]) {
    assert.equal(lowMemory(ram * 1024 ** 3, cpu), small);
  }
});

function harness(pick, invalid) {
  const values = { 'xynapseLight.economy': 'off', 'xynapseLight.colorIndents': true,
    'xynapseLight.inlineErrors': true, 'editor.snippetSuggestions': 'inline' };
  const writes = [];
  const config = {
    get(key) { return key === 'economy' ? values['xynapseLight.economy'] : values[key]; },
    inspect(key) { return { globalValue: values[key] }; },
    async update(key, value, target) {
      assert.equal(target, 1);
      if (key === invalid) throw Error('readonly');
      writes.push(key);
      values[key] = value;
    },
  };
  const messages = [];
  const vscode = {
    workspace: { getConfiguration: () => config },
    window: { showQuickPick: pick, showInformationMessage: m => messages.push(m) },
    ConfigurationTarget: { Global: 1 }
  };
  return { vscode, values, writes, messages };
}

test('cancel never writes settings, changing one checkbox preserves the rest', async () => {
  const app = harness(() => undefined);
  await showSettings(app.vscode);
  assert.deepEqual(app.writes, []);
  app.vscode.window.showQuickPick = items => items.filter(i => i.picked && i.key !== 'editor.snippetSuggestions');
  await showSettings(app.vscode);
  assert.deepEqual(app.writes, ['editor.snippetSuggestions']);
  assert.equal(app.values['editor.snippetSuggestions'], 'none');
  assert.deepEqual(app.messages, []);
});

test('a failed group change restores prior preferences', async () => {
  const app = harness(() => [], 'xynapseLight.inlineErrors');
  await assert.rejects(showSettings(app.vscode), /readonly/);
  assert.equal(app.values['xynapseLight.colorIndents'], true);
  assert.equal(app.values['xynapseLight.inlineErrors'], true);
});

test('the current economy decision lives until the host restarts', async () => {
  const app = harness(items => items.filter(i => i.picked || i.key === 'xynapseLight.economy'));
  assert.equal(economy(app.vscode), false);
  await showSettings(app.vscode);
  assert.equal(app.values['xynapseLight.economy'], 'on');
  assert.equal(economy(app.vscode), false);
  assert.equal(app.messages.length, 1);
});

test('indent bands respect tab stops and impose a per-line limit', () => {
  assert.deepEqual(indentSpans('    \t  x', 4), [[0,0,4],[1,4,5]]);
  assert.deepEqual(indentSpans('  \t    x', 4), [[0,0,3],[1,3,7]]);
  assert.deepEqual(indentSpans('  x', 'auto'), []);
  assert.equal(indentSpans(' '.repeat(2000000), 1).length, 16);
});

test('folded and large files get viewport-only bands and at most one short error per line', () => {
  const calls = [];
  const draws = new Map();
  const editor = {
    visibleRanges: [{ start: { line: 0 }, end: { line: 0 } }, { start: { line: 9000 }, end: { line: 9900 } }],
    options: { tabSize: 4 },
    document: { languageId: 'kumir', uri: { scheme: 'file' }, lineCount: 10000,
      lineAt(line) { calls.push(line); return { text: '    вывод 42', range: { end: 12 } }; } },
    setDecorations(key, value) { draws.set(key, value); }
  };
  const problems = [20, 9001, 9001].map(line => ({
    message: 'X'.repeat(200) + '\nвторая строка', range: { start: { line } }, severity: 0
  }));
  const vscode = { Range: class {}, languages: { getDiagnostics: () => problems }, DiagnosticSeverity: { Error: 0 } };
  decorate(vscode, editor, ['band'], 'error', 90);
  assert.equal(draws.get('band').length, 90);
  assert.equal(draws.get('error').length, 1);
  assert.equal(draws.get('error')[0].renderOptions.after.contentText.length, 80);
  assert.equal(calls.length, 91);
  assert.ok(!calls.includes(20));
});
