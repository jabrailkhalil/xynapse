import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { certificate } from "./check.mjs";
import { run, replay } from "./bench.mjs";

const data = file => readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const qwen = JSON.parse(data("./qwen.json"));

test("the published table regenerates every prompt, trajectory and cost", async () => {
  assert.equal(createHash("sha256").update(data("./qwen.json")).digest("hex"),
    "cff4858b4d83198f2a14503ac273f2cf6379cc9ebb58fda0780946bf4bf44a96");
  assert.deepEqual(await replay(qwen.rows), qwen);
  const { groups, collection } = qwen.summary;
  assert.equal(collection.repeatedDirections, 0);
  assert.deepEqual(collection.votes, { A: 107, TIE: 0, B: 7, unknown: 0 });
  assert.equal(collection.all.nonStop, 0);
  for (const [arm, calls, tokens, abstentions] of [
    ["exhaustive", 114, 48012, 0], ["full", 93, 39171, 0], ["standard", 77, 32472, 3],
  ]) {
    const row = groups.all[arm];
    assert.deepEqual([row.calls, row.tokens, row.abstain, row.wrong], [calls, tokens, abstentions, 0]);
  }
});

test("the cloud table reproduces all model prompts, early exits and token counts", async () => {
  const raw = data("./yandex.json");
  assert.equal(createHash("sha256").update(raw).digest("hex"),
    "03efa0ad85252ad6288abefd67c6e282b9de2b6e56e2d146a1ae878592d50c5f");
  const recorded = JSON.parse(raw);
  assert.deepEqual(await replay(recorded.rows), recorded);
  const { groups, collection } = recorded.summary;
  assert.equal(collection.repeatedDirections, 0);
  assert.deepEqual(collection.votes, { A: 89, TIE: 1, B: 24, unknown: 0 });
  assert.equal(collection.all.nonStop, 0);
  for (const [arm, calls, tokens, abstentions] of [
    ["exhaustive", 114, 43401, 0], ["full", 76, 28842, 0], ["standard", 68, 25889, 2],
  ]) {
    const row = groups.all[arm];
    assert.deepEqual([row.calls, row.tokens, row.abstain, row.wrong], [calls, tokens, abstentions, 0]);
  }
  const example = recorded.summary.detail.find(t => t.id === "audit");
  assert.deepEqual([example.full.winner,example.exhaustive.winner,example.full.calls,example.exhaustive.calls],[1,1,5,12]);
});

test("incomplete or modified evidence fails closed", async () => {
  await assert.rejects(replay(qwen.rows.slice(1)));
  await assert.rejects(replay([...qwen.rows, qwen.rows[0]]));
  await assert.rejects(replay([{ ...qwen.rows[0], left: 1 }, ...qwen.rows.slice(1)]));
  await assert.rejects(replay([{ ...qwen.rows[0], input: -1 }, ...qwen.rows.slice(1)]));
  const unknown = { left: 0, right: 1, verdict: "unknown" };
  assert.throws(() => certificate(2, [unknown, unknown]));
  assert.equal(certificate(2, [unknown]), null);
  assert.equal(certificate(2, [unknown, { left: 1, right: 0, verdict: "B" }]), 0);
});

test("known budget restarts at the root and can leave the fourth option unresolved", () => {
  const cases = qwen.paths.filter(t => t.n === 4);
  assert.equal(cases.length, 5);
  assert.equal(cases.filter(t => t.standard.winner === null).length, 3);
  assert(cases.some(t => t.standard.path.some((e, i) => t.full.path[i] !== e)));
  for (const t of cases) assert.equal(t.standard.cap, 8);
});

test("malformed and tied answers stay distinct, with no second attempts", async () => {
  for (const text of ["TIE", "A or B"]) {
    const hashes = new Set();
    const result = await run(async ({ sha256 }) => {
      assert(!hashes.has(sha256));
      hashes.add(sha256);
      return { text, input: 5, output: 1, finish: text === "TIE" ? "stop" : "length" };
    });
    assert.equal(hashes.size, 114);
    const bad = text !== "TIE";
    assert.equal(result.summary.collection.all.unknown, bad ? 114 : 0);
    assert.equal(result.summary.collection.all.nonStop, bad ? 114 : 0);
    for (const task of result.paths) assert.equal(task.full.winner, bad ? null : 0);
    assert.deepEqual(await replay(result.rows), result);
  }
});
