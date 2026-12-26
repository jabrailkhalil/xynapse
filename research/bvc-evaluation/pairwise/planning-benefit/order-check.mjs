// Secondary diagnostic, offline. Only --write replaces the report.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { certificate } from "./check.mjs";
import { replay, tasksHash } from "./bench.mjs";

const file = name => new URL(name, import.meta.url);
const sha = text => createHash("sha256").update(text).digest("hex");
const read = name => readFileSync(file(name), "utf8").replaceAll("\r\n", "\n");
const cases = JSON.parse(read("./tasks.json"));
const gui = file("../../../../plugins/continue-main/gui/");
const esbuild = createRequire(new URL("package.json", gui))("esbuild");
const bundle = esbuild.buildSync({
  entryPoints: [fileURLToPath(new URL("src/components/architecture/planning.ts", gui))],
  write: false, bundle: true, minify: true, target: "node20", platform: "node", format: "esm",
});
const { compare, requester } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);

function* orders(items) {
  if (!items.length) yield [];
  for (const first of items) {
    for (const tail of orders(items.filter(x => x !== first))) yield [first, ...tail];
  }
}

async function trace(problem, table, priority, cap, reference, original) {
  const { task, context, plan } = problem;
  const n = priority.length, signal = new AbortController().signal;
  const selected = [], byName = new Map(plan.options.map((o, i) => [o.name, i]));
  const ask = requester({
    async *llmStreamChat({ messages, completionOptions }) {
      assert.deepEqual(completionOptions, { temperature: 0, maxTokens: 32 });
      const { A, B } = JSON.parse(messages[1].content);
      // The transport identifies original options by name. Below we independently
      // check each GUI ballot by applying the positional permutation.
      const row = table.get(n * byName.get(A.name) + byName.get(B.name));
      assert(row && !selected.includes(row));
      assert.equal(sha(JSON.stringify(messages)), row.sha256);
      selected.push(row);
      yield [{ role: "assistant", content: row.verdict }];
    },
  }, "frozen", signal, () => {});
  const reordered = { ...plan, options: priority.map(i => plan.options[i]) };
  const vote = await compare(ask, { task, context }, { plan: reordered, notes: "", reviews: {} },
    cap, signal, () => {});
  assert(vote.ballots.length <= cap && selected.length === vote.ballots.length);
  const path = vote.ballots.map(({ left, right, verdict }, index) => {
    const row = table.get(n * priority[left] + priority[right]);
    assert.equal(row, selected[index]);
    assert.equal(verdict, row.verdict);
    return n * left + right;
  });
  const winner = vote.decision.winner ?? null;
  assert.equal(winner, certificate(n, vote.ballots));
  if (original) assert.deepEqual({ cap, path, winner }, original);
  const chosen = winner === null ? null : priority[winner];
  if (chosen !== null || cap === table.size) assert.equal(chosen, reference);
  return { chosen, queries: path.length,
    tokens: selected.reduce((sum, r) => sum + r.input + r.output, 0), path };
}

function totals(rows, arm, weight = () => 1) {
  const out = { cases: 0, queries: 0, tokens: 0, certificates: 0, abstentions: 0,
    differencesFromExhaustive: 0, wrongWinners: 0, differentFromOriginalWinner: 0,
    firstByPriority: 0, fewerQueries: 0 };
  for (const r of rows) {
    const v = r[arm], w = weight(r);
    out.cases += w;
    out.queries += v.queries * w;
    out.tokens += v.tokens * w;
    out.certificates += (v.chosen !== null) * w;
    out.abstentions += (v.chosen === null) * w;
    out.differencesFromExhaustive += (v.chosen !== r.exhaustive.chosen) * w;
    out.wrongWinners += (v.chosen !== null && v.chosen !== r.exhaustive.chosen) * w;
    out.differentFromOriginalWinner += (v.chosen !== null && v.chosen !== r.originalWinner) * w;
    out.firstByPriority += (v.chosen === r.order[0]) * w;
    out.fewerQueries += (v.queries < r.exhaustive.queries) * w;
  }
  return out;
}

const aggregate = (rows, weight) => Object.fromEntries(
  ["exhaustive", "full", "limited"].map(arm => [arm, totals(rows, arm, weight)])
);

async function examine(name) {
  const raw = read("./" + name + ".json"), frozen = JSON.parse(raw);
  assert.deepEqual(await replay(frozen.rows), frozen);
  const results = [], tasks = [];
  const paths = createHash("sha256");
  for (const [k, problem] of cases.entries()) {
    const n = problem.plan.options.length, m = n * (n - 1);
    const all = frozen.rows.filter(r => r.id === problem.id);
    const table = new Map(all.map(r => [n * r.left + r.right, r]));
    assert.equal(table.size, m);
    const scores = Array(n).fill(0);
    for (const r of all) {
      assert(["A", "B", "TIE"].includes(r.verdict));
      const a = { A: 2, B: 0, TIE: 1 }[r.verdict];
      scores[r.left] += a;
      scores[r.right] += 2 - a;
    }
    const maximum = Math.max(...scores);
    const ids = [...scores.keys()], top = ids.filter(i => scores[i] === maximum);
    const run = [];
    for (const order of orders(ids)) {
      const expected = order.find(i => top.includes(i));
      const original = run.length ? undefined : frozen.paths[k];
      const full = await trace(problem, table, order, m, expected, original?.full);
      const limited = await trace(problem, table, order, Math.min(8, m), expected, original?.standard);
      const exhaustive = { chosen: expected, queries: m, tokens: all.reduce((s, r) => s + r.input + r.output, 0) };
      const entry = { id: problem.id, order, originalWinner: top[0], unique: top.length === 1,
        full, limited, exhaustive };
      paths.update(JSON.stringify(entry) + "\n");
      run.push(entry);
    }
    assert.equal(run.length, [0, 0, 2, 6, 24][n]);
    // Each tied maximum must head the maxima in exactly 1 / |top| of the orders.
    const wins = arm => ids.map(i => run.filter(r => r[arm].chosen === i).length);
    assert.deepEqual(wins("full"), ids.map(i => top.includes(i) ? run.length / top.length : 0));
    const perTask = arm => ({
      wins: wins(arm), queries: run.reduce((s, r) => s + r[arm].queries, 0),
      queryRange: [Math.min(...run.map(r => r[arm].queries)), Math.max(...run.map(r => r[arm].queries))],
      tokens: run.reduce((s, r) => s + r[arm].tokens, 0),
      abstentions: run.filter(r => r[arm].chosen === null).length,
    });
    tasks.push({ id: problem.id, n, scores, top, orders: run.length,
      full: perTask("full"), limited: perTask("limited") });
    results.push(...run);
  }
  assert.equal(results.length, 174);
  const count = t => t.order.length;
  const aggregates = {
    all: aggregate(results),
    bySize: Object.fromEntries([2, 3, 4].map(n => [n, aggregate(results.filter(t => count(t) === n))])),
    uniqueMaximum: aggregate(results.filter(t => t.unique)),
    tiedMaximum: aggregate(results.filter(t => !t.unique)),
    // Exact common denominator for the expected sum over one order per task.
    expectedTotals: { divisor: 24,
      numerators: aggregate(results, t => ({ 2: 12, 3: 4, 4: 1 })[count(t)]) },
  };
  return { sourceSha256: sha(raw), traceSha256: paths.digest("hex"), tasks, aggregates };
}

assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--write"));
const report = { tasksHash, qwen: await examine("qwen"), yandex: await examine("yandex") };
if (process.argv[2] === "--write") {
  writeFileSync(file("./order-check.json"), JSON.stringify(report, null, 2) + "\n");
} else {
  assert.deepEqual(report, JSON.parse(read("./order-check.json")));
}
for (const name of ["qwen", "yandex"]) console.log(name, report[name].aggregates.all);
