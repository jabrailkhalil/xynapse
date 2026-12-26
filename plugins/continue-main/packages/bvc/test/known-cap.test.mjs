import assert from "node:assert/strict";
import { test } from "node:test";

import {
  decideBvcKnownCapPairwise as known,
  decideBvcGuardedPairwise as guard,
  isValidPlanContent,
  runBvc,
} from "../dist/index.js";

const plan = (name) =>
  [
    "# Project Plan",
    "## Description",
    name,
    "## Disputed Decisions",
    "None.",
    "## File Structure",
    "parser.ts",
    "## File Descriptions",
    "Parse the configuration.",
    "## Implementation Order",
    "1. Preserve zero. Test the fallback.",
    "## Technologies",
    "TypeScript.",
  ].join("\n");
const shifted = (name) => plan(name).replace(/^#/gm, "##");
const roles = ["Developer", "Reviewer", "Tester", "Architect"].map((name) => ({
  name,
  modelId: name,
}));
const q = (left, right, verdict = "A") => ({ left, right, verdict });
const done = (text) => ({ text, finishReason: "stop" });
async function invoke(options, emit, n = 3) {
  const calls = [];
  const adapter = {
    async *stream(r) {
      calls.push(r);
      yield emit(r);
    },
  };
  let result;
  for await (const e of runBvc({
    task: "Check zero",
    roles: roles.slice(0, n),
    adapter,
    options,
  })) {
    if (e.type === "complete") result = e.result;
  }
  assert.equal(result.callsUsed, calls.length);
  assert.ok(calls.length <= result.callLimit);
  return { result, calls };
}

test("A fixed budget determines the fourth question and survives an unavailable vote", () => {
  const path = Object.freeze([q(0, 1), q(0, 2), q(1, 0)].map(Object.freeze));
  assert.deepEqual(known(3, 4, path).next, { left: 2, right: 0 });
  assert.deepEqual(known(3, 5, path).next, { left: 1, right: 2 });
  assert.equal(known(3, 4, [...path, q(2, 0, "B")]).winner, 0);
  assert.equal(known(3, 4, [...path, q(2, 0)]).winner, undefined);
  assert.equal(known(3, 4, [...path, q(2, 0)]).next, undefined);
  assert.equal(known(3, 5, [...path, q(1, 2), q(2, 1)]).winner, 0);
  const loss = [q(0, 1), q(0, 2), q(1, 0, "unknown")];
  assert.deepEqual(known(3, 4, loss).next, { left: 2, right: 0 });
  assert.equal(known(3, 4, [...loss, q(2, 0, "B")]).winner, 0);
  assert.equal(guard(3, path, 1).next.right, 2);
});

test("Known-budget stop and prefix validation fail closed", () => {
  assert.equal(known(1, 0).winner, 0);
  assert.equal(known(4, 4).minimumAdditional, 5);
  assert.equal(known(4, 4).next, undefined);
  assert.throws(() => known(4, 3, [q(0, 1)]), /stopped/);
  for (const n of [0, 5, 1.3, NaN]) assert.throws(() => known(n, 0));
  for (const cap of [undefined, NaN, Infinity, -1, 2.1, 13, "8"])
    assert.throws(() => known(4, cap));
  assert.throws(() => known(3, 3, null));
  assert.throws(() => known(3, 0, [q(0, 1)]));
  assert.throws(() => known(3, 4, [q(1, 0)]), /policy/);
  assert.throws(() => known(3, 4, [q(0, 1, "win")]), /verdict/);
  assert.throws(() => known(2, 2, [q(0, 1), q(1, 0)]), /stopped/);
  assert.throws(() => known(3, 4, [q(0, 1), q(0, 1)]), /Duplicate/);
  assert.throws(
    () => known(3, 5, [q(0, 1), q(0, 2), q(1, 0), q(2, 0)]),
    /policy/,
  );
});

test("A known comparison budget excludes proposal calls and is recorded on the trace", async () => {
  let sent = 0;
  const { result } = await invoke(
    { mode: "pairwise", pairwiseObjective: "known", maxCalls: 7 },
    (r) =>
      r.phase === "candidate"
        ? done(plan(r.role))
        : done(++sent === 4 ? "B" : "A"),
  );
  assert.equal(result.plan, plan("Developer"));
  assert.equal(result.callsUsed, 7);
  assert.equal(result.pairwise.objective, "known");
  assert.equal(result.pairwise.comparisonCap, 4);
  assert.deepEqual(result.pairwise.ballots, [
    q(0, 1),
    q(0, 2),
    q(1, 0),
    q(2, 0, "B"),
  ]);
  assert.equal(result.pairwise.decision.winner, 0);
});

test("Reduced groups clip the comparison cap, including singletons", async () => {
  for (const unique of [1, 2, 3, 4]) {
    const { result } = await invoke(
      { mode: "pairwise", pairwiseObjective: "known", maxCalls: 25 },
      (r) =>
        r.phase === "candidate"
          ? done(plan(roles.findIndex((x) => x.name === r.role) % unique))
          : done("A"),
      4,
    );
    assert.equal(result.pairwise.comparisonCap, unique * (unique - 1));
    assert.equal(result.pairwise.candidates.length, unique);
    assert.equal(result.pairwise.decision.winner, 0);
    assert.equal(result.plan, plan(0));
  }
});

test("Shortfall and local input rejection cannot silently widen the comparison budget", async () => {
  const base = { mode: "pairwise", pairwiseObjective: "known", maxCalls: 7 };
  const propose = (r) => done(plan(r.role + ".".repeat(1400)));
  const { result } = await invoke({ ...base, maxPromptChars: 3000 }, propose);
  assert.equal(result.status, "failed");
  assert.equal(result.callsUsed, 3);
  assert.equal(result.pairwise.comparisonCap, 4);
  assert.ok(
    result.pairwise.ballots.length > 0 && result.pairwise.ballots.length <= 4,
  );
  assert.ok(result.pairwise.ballots.every((x) => x.verdict === "unknown"));
  assert.ok(
    result.calls
      .filter((c) => c.phase === "comparison")
      .every((c) => !c.attempted),
  );
  const short = await invoke({ ...base, maxCalls: 5 }, propose);
  assert.equal(short.result.callsUsed, 3);
  assert.equal(short.result.pairwise.ballots.length, 0);
  assert.match(short.result.reason, /at least 3/);
});

test("Markdown normalization is opt-in and does not change original responses", async () => {
  const first = { mode: "first-valid", maxCalls: 1 };
  const without = await invoke(first, () => done(shifted("D")));
  assert.equal(without.result.status, "failed");
  const { result } = await invoke(
    { ...first, normalizeProposalHeadings: true },
    () => done(shifted("D")),
  );
  assert.equal(result.plan, plan("D"));
  assert.equal(result.history[0].content, shifted("D"));
  assert.deepEqual(result.firstValid.normalizedRoles, ["Developer"]);
  assert.equal(isValidPlanContent(shifted("D")), false);
  await assert.rejects(
    invoke({ ...first, normalizeProposalHeadings: "false" }, () => done("x")),
    /boolean/,
  );
});

test("Only complete proposals can be normalized and grouped", async () => {
  const { result } = await invoke(
    {
      mode: "pairwise",
      pairwiseObjective: "known",
      normalizeProposalHeadings: true,
    },
    (r) =>
      r.role === "Developer"
        ? done(shifted("common"))
        : r.role === "Reviewer"
          ? done(plan("common"))
          : r.role === "Tester"
            ? { text: shifted("partial"), finishReason: "length" }
            : { text: shifted("missing") },
    4,
  );
  assert.equal(result.plan, plan("common"));
  assert.equal(result.callsUsed, 4);
  assert.deepEqual(result.pairwise.normalizedRoles, ["Developer"]);
  assert.deepEqual(result.pairwise.candidates, [
    { roles: ["Developer", "Reviewer"] },
  ]);
  assert.deepEqual(
    result.pairwise.excluded.map((x) => x.reason),
    ["truncated", "unconfirmed"],
  );
  assert.equal(result.history[0].content, shifted("common"));
});
