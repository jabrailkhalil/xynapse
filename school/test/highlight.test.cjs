'use strict';

// node --test school/test/highlight.test.cjs
// XY_TEST_APP_ROOT points to the unpacked resources/app. Set XY_TEST_PACKAGED_HIGHLIGHT=1
// to check its installed school extension instead of the source files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const school = path.resolve(__dirname, '..');
const packaged = process.env.XY_TEST_PACKAGED_HIGHLIGHT === '1';
const app = process.env.XY_TEST_APP_ROOT ? path.resolve(process.env.XY_TEST_APP_ROOT) : [
  path.resolve(school, '../tmp/next/resources/app'),
  path.resolve(school, '../out/Xynapse-Light-' + require('../package.json').version + '/Portable/resources/app')
].find(p => fs.existsSync(path.join(p, 'node_modules/vscode-oniguruma/release/onig.wasm')));
if (packaged) assert.ok(app, 'Set XY_TEST_APP_ROOT to a Light resources/app directory');
const dir = packaged ? path.join(app, 'extensions/xynapse-school') : path.join(school, 'extension');
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const config = read('kumir-language-configuration.json');
const snippets = read('kumir-snippets.json');
const grammar = read('kumir-grammar.tmLanguage.json');

test('Kumir is a local TextMate language for .kum files', () => {
  const pkg = read('package.json').contributes;
  const language = pkg.languages.find(l => l.id === 'kumir');
  assert.ok(language.extensions.includes('.kum'));
  assert.ok(language.aliases.includes('КуМир'));
  assert.deepEqual(read(language.configuration), config);
  const entry = pkg.grammars.find(g => g.language === language.id);
  assert.equal(entry.scopeName, 'source.kumir');
  assert.equal(entry.scopeName, grammar.scopeName);
  assert.deepEqual(read(entry.path), grammar);
  assert.deepEqual(read(pkg.snippets.find(s => s.language === language.id).path), snippets);
});

test('Kumir indentation uses Cyrillic word boundaries and ignores prose', () => {
  const more = new RegExp(config.indentationRules.increaseIndentPattern);
  const less = new RegExp(config.indentationRules.decreaseIndentPattern);
  for (const line of ['нач', '  нач | пример', 'нц 3 раза', 'нц пока да', 'нц', 'то', 'иначе', 'если x > 2 то', 'если(x)то', 'выбор', 'при x = 5:', 'исп Ромб']) {
    assert.ok(more.test(line), line);
  }
  for (const line of ['кон', 'всё', '  все | OK', 'иначе', 'кц', 'кц при x = 2', 'кц_при x', 'кон исп', 'кон_исп', 'при да:']) {
    assert.ok(less.test(line), line);
  }
  for (const line of ['| нач', '# если то', 'вывод "нц"', 'использовать Робот', 'начало', 'точка', 'если x то вывод 5 все', 'если да | то', 'конец', 'всегда', 'пример']) {
    assert.equal(more.test(line) || less.test(line), false, line);
  }
  assert.equal(config.comments.lineComment, '|');
  assert.deepEqual('число_1 Ёлка'.match(new RegExp(config.wordPattern, 'g')), ['число_1', 'Ёлка']);
});

test('Kumir templates resolve placeholders without accessing editor or environment state', () => {
  const keys = [];
  for (const { body, prefix } of Object.values(snippets)) {
    keys.push(...[prefix].flat());
    const values = new Map();
    const sample = body.join('\n').replace(/\$\{(\d+):([^}]+)\}/g, (_, index, value) => {
      values.set(index, value);
      return value;
    }).replace(/\$(\d+)/g, (text, index) => index === '0' ? '' : values.get(index) || text);
    assert.doesNotMatch(sample, /\$/);
    assert.ok(body.join('\n').endsWith('$0'));
  }
  for (const key of ['алг', 'если', 'нц', 'для', 'пока', 'ввод', 'вывод']) assert.ok(keys.includes(key));
});

async function textMate(t, files = new Map()) {
  const mod = name => path.join(app, 'node_modules', name);
  const tm = require(mod('vscode-textmate'));
  const onig = require(mod('vscode-oniguruma'));
  const wasm = fs.readFileSync(mod('vscode-oniguruma/release/onig.wasm'));
  await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const registry = new tm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: patterns => new onig.OnigScanner(patterns),
      createOnigString: str => new onig.OnigString(str)
    }),
    loadGrammar: async scope => {
      if (scope === grammar.scopeName) return grammar;
      const file = files.get(scope);
      return file ? tm.parseRawGrammar(fs.readFileSync(file, 'utf8'), file) : null;
    }
  });
  t.after(() => registry.dispose());
  return { registry, tm };
}

test('Real packaged TextMate and Oniguruma engines tokenize Russian Kumir', {
  skip: !app && 'Set XY_TEST_APP_ROOT to a Light resources/app directory'
}, async t => {
  const { registry, tm } = await textMate(t);
  const lang = await registry.loadGrammar(grammar.scopeName);
  const tokenize = (line, state = tm.INITIAL) => lang.tokenizeLine(line, state);
  const tokens = line => tokenize(line).tokens.map(tok =>
    [line.slice(tok.startIndex, tok.endIndex), tok.scopes.at(-1)]);
  function check(line, examples) {
    const actual = tokens(line);
    for (const [text, scope] of Object.entries(examples)) {
      assert.ok(actual.some(([v, k]) => v === text && k === scope + '.kumir'),
        line + ' missing ' + text + ' as ' + scope + ': ' + JSON.stringify(actual));
    }
  }
  check('алг цел площадь фигуры(арг вещ ширина, арг рез целтаб А)', {
    алг: 'storage.type.function', цел: 'storage.type', 'площадь фигуры': 'entity.name.function',
    вещ: 'storage.type', 'арг рез': 'storage.modifier', целтаб: 'storage.type'
  });
  check('использовать Робот', { использовать: 'keyword.control.import', Робот: 'entity.name.type.module' });
  check('нц пока слева свободно и не справа стена', {
    нц: 'keyword.control.flow', пока: 'keyword.control.flow', и: 'keyword.operator.logical',
    не: 'keyword.operator.logical', 'слева свободно': 'support.function.actor', 'справа стена': 'support.function.actor'
  });
  check('если аргумент <> нет то закрасить всё', {
    если: 'keyword.control.flow', '<>': 'keyword.operator.comparison',
    нет: 'constant.language.boolean', то: 'keyword.control.flow', закрасить: 'support.function.actor', всё: 'keyword.control.flow'
  });
  check('кц_при да', { кц_при: 'keyword.control.flow', да: 'constant.language.boolean' });
  check('кц при аргумент ≥ 3', { 'кц при': 'keyword.control.flow', '≥': 'keyword.operator.comparison' });
  check('знач := sqrt(3.5е-2 + $FF) ** 2', {
    знач: 'variable.language', ':=': 'keyword.operator.assignment', sqrt: 'support.function.builtin',
    '3.5е-2': 'constant.numeric', '$FF': 'constant.numeric.hex', '**': 'keyword.operator.arithmetic', '2': 'constant.numeric'
  });
  check('вывод "Да | нет # 1", \'и\', нс | вывод 2', {
    вывод: 'support.function.io', '"Да | нет # 1"': 'string.quoted.double', "'и'": 'string.quoted.single',
    нс: 'constant.language', '| вывод 2': 'comment.line'
  });
  check('ввод x # пояснение', { ввод: 'support.function.io', '# пояснение': 'comment.line.documentation' });
  check('вывод с[дс], дс(с), нс', { дс: 'constant.language', нс: 'constant.language' });
  check('вывод дс(с)', { дс: 'support.function.builtin' });
  for (const line of ['начало аргумент всё_ещё строка1 выводится пример целое', 'display sqrt_value x22 цена_3 конец']) {
    assert.ok(tokens(line).every(([,scope]) => scope === grammar.scopeName), line);
  }
  for (const text of ['вывод "не закрыто', "вывод 'нет", '# комментарий', '| заметка']) {
    const next = tokenize('кон', tokenize(text).ruleStack);
    assert.equal(next.tokens[0].scopes.at(-1), 'keyword.control.flow.kumir');
  }
  // Keep the test independent of wall-clock speed on school computers.
  const longest = 'алг ' + 'яя '.repeat(3990) + '| конец';
  assert.equal(tokenize(longest).tokens.at(-1).scopes.at(-1), 'comment.line.kumir');
});

if (packaged) test('The shipped built-in language grammars tokenize offline', async t => {
  const files = new Map(), scopes = new Map();
  for (const name of ['cpp', 'python', 'typescript-basics', 'javascript', 'sql', 'html', 'css']) {
    const folder = path.join(app, 'extensions', name);
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    for (const g of pkg.contributes.grammars) {
      files.set(g.scopeName, path.join(folder, g.path));
      if (g.language) scopes.set(g.language, g.scopeName);
    }
  }
  const { registry, tm } = await textMate(t, files);
  const examples = {
    python: ['print("Привет")', 'print', 'support.function'],
    javascript: ['const n = 42;', 'const', 'storage.type'],
    typescript: ['const n: number = 42;', 'number', 'support.type'],
    cpp: ['int n = 42;', 'int', 'storage.type'],
    sql: ['SELECT 42 AS ответ;', 'SELECT', 'keyword'],
    html: ['<p>Привет</p>', 'p', 'entity.name.tag'],
    css: ['p { color: red; }', 'color', 'support.type.property-name']
  };
  for (const [id, [line, word, prefix]] of Object.entries(examples)) {
    await t.test(id, async () => {
      const scope = scopes.get(id);
      assert.ok(scope, 'Missing language registration for ' + id);
      const lang = await registry.loadGrammar(scope);
      const { tokens } = lang.tokenizeLine(line, tm.INITIAL);
      assert.ok(tokens.some(tok => line.slice(tok.startIndex, tok.endIndex) === word &&
        tok.scopes.some(s => s.startsWith(prefix + '.'))), JSON.stringify(tokens));
    });
  }
});
