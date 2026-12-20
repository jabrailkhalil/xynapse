// Deliberately independent of the SDK, the scheduler and the GUI.
import assert from "node:assert/strict";
export function certificate(n, rows) {
  const values = Array(n).fill(0), seen = new Set(), unresolved = new Set();
  for (const { left, right, verdict } of rows) {
    for (const x of [left, right]) assert(Number.isInteger(x) && x >= 0 && x < n);
    assert(left !== right && !seen.has(n * left + right));
    seen.add(n * left + right);
    assert(["A", "B", "TIE", "unknown"].includes(verdict));
    if (verdict === "unknown") { unresolved.add(n * left + right); continue; }
    const a = verdict === "A" ? 2 : verdict === "B" ? 0 : 1;
    values[left] += a; values[right] += 2 - a;
  }
  const holes = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      if (i !== j && (!seen.has(n * i + j) || unresolved.has(n * i + j))) holes.push([i, j]);
  let answer;
  function unanimous(p) {
    if (p === holes.length) {
      const w = values.indexOf(Math.max(...values));
      if (answer === undefined) answer = w;
      return w === answer;
    }
    const [i, j] = holes[p];
    for (let a = 0; a <= 2; a++) {
      values[i] += a; values[j] += 2 - a;
      const ok = unanimous(p + 1);
      values[i] -= a; values[j] -= 2 - a;
      if (!ok) return false;
    }
    return true;
  }
  return unanimous(0) ? answer : null;
}

function totals(rows) {
  const input = rows.reduce((a, r) => a + r.input, 0);
  const output = rows.reduce((a, r) => a + r.output, 0);
  return { calls: rows.length, input, output, tokens: input + output,
    unknown: rows.filter(r => r.verdict === "unknown").length,
    nonStop: rows.filter(r => r.finish !== "stop").length };
}
export function summarize(rows, paths) {
  assert.equal(new Set(rows.map(r => r.sha256)).size, rows.length);
  const detail = paths.map(({ id, n, full, standard }) => {
    const all = rows.filter(r => r.id === id);
    const lookup = new Map(all.map(r => [n * r.left + r.right, r]));
    assert.equal(all.length, n * (n - 1));
    assert.equal(lookup.size, all.length);
    const winner = certificate(n, all);
    function verify(order, cap) {
      assert.equal(order.cap, cap);
      assert(order.path.length <= cap && new Set(order.path).size === order.path.length);
      const subset = order.path.map(i => lookup.get(i));
      assert.equal(certificate(n, subset), order.winner);
      for (let i = 0; i < subset.length; i++) assert.equal(certificate(n, subset.slice(0, i)), null);
      if (order.winner !== null || cap === all.length) assert.equal(order.winner, winner);
      return { winner: order.winner, ...totals(subset) };
    }
    assert.deepEqual(all.filter(r => r.stage === "full").map(r => n * r.left + r.right), full.path);
    return { id, n, exhaustive: { winner, ...totals(all) },
      full: verify(full, all.length), standard: verify(standard, Math.min(8, all.length)) };
  });
  const groups = {};
  for (const size of [2, 3, 4, "all"]) {
    const tasks = detail.filter(t => t.n === size || size === "all");
    const result = { tasks: tasks.length };
    for (const arm of ["exhaustive", "full", "standard"]) {
      const outputs = tasks.map(t => t[arm]);
      const sum = key => outputs.reduce((v, o) => v + o[key], 0);
      result[arm] = Object.fromEntries(["calls", "input", "output", "tokens", "unknown", "nonStop"].map(k => [k, sum(k)]));
      result[arm].abstain = outputs.filter(o => o.winner === null).length;
      result[arm].agree = tasks.filter(t => t[arm].winner === t.exhaustive.winner).length;
      result[arm].wrong = tasks.filter(t => t[arm].winner !== null && t[arm].winner !== t.exhaustive.winner).length;
      result[arm].savedCalls = result.exhaustive.calls - sum("calls");
      result[arm].savedTokens = result.exhaustive.tokens - sum("tokens");
    }
    groups[size] = result;
  }
  return { groups, detail, collection: { all: totals(rows), fill: totals(rows.filter(r => r.stage === "fill")),
    repeatedDirections: rows.length - new Set(rows.map(r => [r.id, r.left, r.right].join("/"))).size,
    votes: Object.fromEntries(["A", "TIE", "B", "unknown"].map(v => [v, rows.filter(r => r.verdict === v).length])) } };
}
