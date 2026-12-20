import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createBvcPairwiseScheduler,
  decideBvcBudgetedPairwise as coverage,
  decideBvcGuardedPairwise as guarded,
  scaleBvcPairwiseCosts,
  decideBvcPairwise as decide,
  groupBvcCandidates,
  isValidPlanContent,
  parseBvcVerdict,
  runBvc,
} from "../dist/index.js";

const plan = (name) =>
  "# Project Plan\n\n## Description\n" +
  name +
  " proposal\n\n## Disputed Decisions\nPreserve empty values.\n\n## File Structure\nsrc/parser.ts\n" +
  "\n## File Descriptions\nParser.\n\n## Implementation Order\n1. Test the empty input.\n" +
  "\n## Technologies\nTypeScript.\n";
const roles = ["Developer", "Reviewer", "Tester", "Architect"].map((name) => ({
  name,
  modelId: "model-" + name,
}));
const vote = (left, right, verdict) => ({ left, right, verdict });
const normal = (text) => ({ text, finishReason: "stop" });

async function run({
  count = 4,
  handler,
  options,
  signal,
  onEvent,
  ...overrides
} = {}) {
  const requests = [];
  const events = [];
  const adapter = {
    async *stream(request) {
      requests.push(request);
      if (handler) yield* handler(request);
      else
        yield normal(request.phase === "candidate" ? plan(request.role) : "A");
    },
  };
  for await (const event of runBvc({
    task: "Fix the parser",
    context: "Keep zero",
    roles: roles.slice(0, count),
    adapter,
    options: { mode: "pairwise", ...options },
    signal,
    ...overrides,
  })) {
    events.push(event);
    onEvent?.(event);
  }
  const result = events.at(-1).result;
  assert.equal(result.policyVersion, "bvc-pairwise-v1");
  assert.equal(result.callsUsed, requests.length);
  assert.ok(result.callsUsed <= result.callLimit);
  assert.equal(result.verification, "not_run");
  return { requests, result, events };
}

test("the capped objective checks feasibility, rejects missing caps and falls back on outages", async () => {
  assert.throws(() => coverage(4, []), RangeError);
  assert.throws(() => coverage(4, [], -1), RangeError);
  assert.equal(coverage(4, [], 4).next, undefined);
  assert.equal(coverage(4, [], 4).minimumAdditional, 5);
  assert.deepEqual(coverage(4, [], 12), decide(4, [], 12));
  const failed = [vote(0, 1, "unknown"), vote(1, 0, "B")];
  assert.deepEqual(coverage(4, failed, 8), decide(4, failed, 8));
  const { result } = await run({
    options: { maxCalls: 9, pairwiseObjective: "coverage" },
    handler: async function* (r) {
      if (r.phase === "candidate") yield normal(plan(r.role));
      else {
        const { A } = JSON.parse(r.messages[1].content);
        yield normal(A === plan("Developer") ? "A" : "B");
      }
    },
  });
  assert.equal(result.pairwise.objective, "coverage");
  assert.equal(result.plan, plan("Developer"));
  assert.equal(result.callsUsed, 9);
  assert.equal(result.pairwise.decision.minimumAdditional, 0);
});

test("guarded order enforces the actual prefix and the ordinary stopping proof", () => {
  assert.equal(guarded(1, []).winner, 0);
  assert.equal(guarded(4, [], 4).next, undefined);
  assert.equal(guarded(4, [], 4).minimumAdditional, 5);
  assert.throws(() => guarded(4, [], Infinity), RangeError);
  const { left, right } = guarded(4, []).next;
  assert.throws(() => guarded(4, [vote(right, left, "A")]), /guard policy/);
  const first = guarded(2, []).next;
  assert.deepEqual(first, { left: 0, right: 1 });
  const end = [{ ...first, verdict: "A" }];
  assert.equal(guarded(2, end).winner, 0);
  assert.throws(() => guarded(2, [...end, vote(1, 0, "B")]), /stopped/);
  for (const n of [2, 3, 4]) {
    for (const label of ["A", "B", "TIE", "unknown"]) {
      const votes = [];
      for (;;) {
        const step = guarded(n, votes);
        const ref = decide(n, votes, n * (n - 1) - votes.length);
        assert.deepEqual(step.bounds, ref.bounds);
        assert.equal(step.winner, ref.winner);
        assert.equal(step.minimumAdditional, ref.minimumAdditional);
        if (!step.next) {
          assert.ok(!ref.next);
          if (label === "unknown") assert.equal(step.minimumAdditional, null);
          else assert.equal(step.winner, 0);
          break;
        }
        votes.push({ ...step.next, verdict: label });
      }
    }
  }
});

test("guarded planning follows its recorded trace, including a failed comparison", async () => {
  let judge = 0;
  const { result } = await run({
    options: { pairwiseObjective: "guarded" },
    async *handler(request) {
      if (request.phase === "candidate") yield normal(plan(request.role));
      else if (++judge === 1) yield { text: "A", finishReason: "length" };
      else yield normal("TIE");
    },
  });
  const trace = result.pairwise;
  assert.equal(trace.objective, "guarded");
  assert.equal(trace.ballots[0].verdict, "unknown");
  assert.equal(trace.ballots.length, judge);
  for (let i = 0; i < judge; i++) {
    const { left, right } = trace.ballots[i];
    assert.deepEqual(guarded(4, trace.ballots.slice(0, i)).next, {
      left,
      right,
    });
  }
  assert.deepEqual(trace.decision, guarded(4, trace.ballots));
});

test("section validation respects Markdown code fences", () => {
  const p = plan("example");
  assert.equal(isValidPlanContent("~~~md\n" + p + "~~~"), false);
  assert.equal(isValidPlanContent(p + "## Technologies\nOther\n"), false);
  assert.equal(isValidPlanContent(p + "~~~\nunfinished"), false);
  assert.equal(
    isValidPlanContent(p.replace("src/parser.ts", "~~~\n## Technologies\n~~~")),
    true,
  );
});

test("only complete verdicts enter the score", () => {
  for (const bad of ["a", "C", "TIE.", "A or B", "B\nA", "A: wins", ""]) {
    assert.equal(parseBvcVerdict(bad), "unknown");
  }
  assert.equal(parseBvcVerdict(" A\n"), "A");
  assert.equal(parseBvcVerdict("TIE"), "TIE");
});

test("deduplicate exact text in support order, then by first appearance", () => {
  const drafts = ["xxx", "y", "x", "y", "Y", "x"].map((content) => ({
    content,
  }));
  assert.deepEqual(
    groupBvcCandidates(drafts).map((g) => g.map((x) => x.content)),
    [["y", "y"], ["x", "x"], ["xxx"], ["Y"]],
  );
  assert.throws(() => groupBvcCandidates([{ content: " " }]));
});

test("tied score favors the immutable higher priority participant", () => {
  const early = decide(2, [vote(0, 1, "A")]);
  assert.equal(early.winner, 0);
  assert.deepEqual(early.bounds, [
    { lower: 2, upper: 4 },
    { lower: 0, upper: 2 },
  ]);
  assert.equal(early.next, undefined);
  const close = decide(2, [vote(0, 1, "B")]);
  assert.equal(close.winner, undefined);
  assert.deepEqual(close.next, { left: 1, right: 0 });
  assert.equal(decide(2, [vote(0, 1, "B"), vote(1, 0, "B")]).winner, 0);
  assert.equal(decide(2, [vote(0, 1, "B"), vote(1, 0, "TIE")]).winner, 1);
});

test("unavailable ballots may force abstention, never become draws", () => {
  const unknown = vote(0, 1, "unknown");
  assert.deepEqual(decide(2, [unknown]).next, { left: 1, right: 0 });
  const uncertain = decide(2, [unknown, vote(1, 0, "TIE")]);
  assert.equal(uncertain.winner, undefined);
  assert.equal(uncertain.next, undefined);
  assert.equal(uncertain.unavailable, 1);
  assert.equal(decide(2, [unknown, vote(1, 0, "B")]).winner, 0);
});

test("cycles and ballot arrival order do not affect the certificate", () => {
  const cycle = [
    vote(0, 1, "A"),
    vote(1, 0, "B"),
    vote(1, 2, "A"),
    vote(2, 1, "B"),
    vote(2, 0, "A"),
    vote(0, 2, "B"),
  ];
  const d = decide(3, cycle);
  assert.equal(d.winner, 0);
  assert.deepEqual(d.bounds, Array(3).fill({ lower: 4, upper: 4 }));
  assert.deepEqual(
    decide(3, cycle.slice(0, 3)),
    decide(3, cycle.slice(0, 3).reverse()),
  );
});

test("reject invalid tables, indices, repeated directions and non-verdicts", () => {
  for (const n of [0, 5, 1.2, Infinity, NaN])
    assert.throws(() => decide(n, []));
  for (const bad of [
    vote(-1, 1, "A"),
    vote(1, 1, "TIE"),
    vote(0, 2, "A"),
    vote(NaN, 1, "A"),
    vote(0, 1, "winner"),
  ])
    assert.throws(() => decide(2, [bad]));
  assert.throws(
    () => decide(3, [vote(0, 2, "B"), vote(0, 2, "unknown")]),
    /Duplicate/,
  );
});

test("four independent candidates use frozen anonymous prompts and no rewrite", async () => {
  const { requests, result } = await run({
    synthesisModelId: "dedicated-judge",
  });
  assert.equal(result.status, "planned");
  assert.equal(result.route, "pairwise");
  assert.equal(result.callLimit, 16);
  assert.equal(result.plan, plan("Developer"));
  assert.equal(result.pairwise.decision.winner, 0);
  assert.equal(result.pairwise.candidates.length, 4);
  assert.equal(result.pairwise.ballots.length, requests.length - 4);
  assert.ok(requests.every((r) => r.phase !== "plan"));
  for (const [i, r] of requests.entries()) {
    const evidence = JSON.parse(r.messages[1].content);
    assert.equal(evidence.task, "Fix the parser");
    assert.equal(evidence.repository_context, "Keep zero");
    assert.equal(r.messages.length, 2);
    if (i < 4) {
      assert.equal(r.phase, "candidate");
      assert.deepEqual(Object.keys(evidence), ["task", "repository_context"]);
    } else {
      assert.equal(r.modelId, "dedicated-judge");
      assert.equal(r.phase, "comparison");
      const b = result.pairwise.ballots[i - 4];
      assert.deepEqual(Object.keys(evidence), [
        "task",
        "repository_context",
        "A",
        "B",
      ]);
      assert.equal(evidence.A, plan(roles[b.left].name));
      assert.equal(evidence.B, plan(roles[b.right].name));
    }
  }
});

test("only confirmed plans with real headings enter the pool", async () => {
  const { result } = await run({
    handler: async function* (r) {
      if (r.role === "Developer")
        yield { text: plan("bad"), finishReason: "length" };
      else if (r.role === "Reviewer") yield { text: plan("unconfirmed") };
      else if (r.role === "Tester") yield normal("a title without a plan");
      else yield normal(plan("one"));
    },
  });
  assert.equal(result.plan, plan("one"));
  assert.equal(result.callsUsed, 4);
  assert.deepEqual(
    result.pairwise.excluded.map((x) => x.reason),
    ["truncated", "unconfirmed", "invalid structure"],
  );
  assert.equal(result.pairwise.decision.fullComparisons, 0);
});

test("an empty candidate pool is a failure", async () => {
  const { result } = await run({
    handler: async function* () {
      yield { text: plan("a") };
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.plan, undefined);
  assert.equal(result.pairwise.candidates.length, 0);
  assert.equal(result.pairwise.decision, undefined);
});

test("two agreeing drafts share a candidate, first decisive vote stops", async () => {
  const { result, events } = await run({
    count: 3,
    handler: async function* (r) {
      yield normal(
        r.phase === "candidate"
          ? plan(r.role === "Developer" ? "rare" : "common")
          : "A",
      );
    },
  });
  assert.equal(result.plan, plan("common"));
  assert.equal(result.callsUsed, 4);
  assert.equal(result.callLimit, 9);
  assert.deepEqual(result.pairwise.candidates[0].roles, ["Reviewer", "Tester"]);
  assert.equal(events.filter((x) => x.type === "ballot").length, 1);
});

test("budget exhaustion never guesses a plan or spends a synthesis call", async () => {
  const { result } = await run({ options: { maxCalls: 4 } });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /limit/);
  assert.equal(result.plan, undefined);
  assert.equal(result.callsUsed, 4);
  assert.equal(result.pairwise.decision.next, undefined);
  assert.equal(result.pairwise.decision.minimumAdditional, 5);
});

test("illegal cardinalities or an impossible draft budget fail before dispatch", async () => {
  const handler = async function* () {
    assert.fail("unexpected model call");
  };
  await assert.rejects(run({ count: 1, handler }), /2–4/);
  await assert.rejects(
    run({ roles: [...roles, { name: "PM", modelId: "m" }], handler }),
    /2–4/,
  );
  await assert.rejects(run({ options: { maxCalls: 3 }, handler }), RangeError);
});

test("refusal, truncation, transport errors, malformed replies and absent metadata never count", async () => {
  const { result } = await run({
    count: 3,
    handler: async function* (r) {
      if (r.phase === "candidate") yield normal(plan(r.role));
      else {
        const { A, B } = JSON.parse(r.messages[1].content);
        if (A === plan("Developer"))
          yield { text: "A", finishReason: "refusal" };
        else if (B === plan("Tester"))
          yield { text: "A", finishReason: "length" };
        else if (A === plan("Tester") && B === plan("Developer"))
          throw new Error("transport");
        else if (A === plan("Tester")) yield normal("A? or B?");
        else yield { text: "A" };
      }
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.pairwise.decision.unavailable, 3);
  assert.equal(result.pairwise.decision.minimumAdditional, null);
  assert.equal(result.callsUsed, 6);
  assert.equal(result.plan, undefined);
  assert.equal(result.pairwise.decision.next, undefined);
});

test("comparison prompts never truncate candidates to fit", async () => {
  const { result } = await run({
    count: 2,
    options: { maxPromptChars: 3000 },
    handler: async function* (r) {
      yield normal(plan(r.role) + "detail ".repeat(310));
    },
  });
  assert.equal(result.callsUsed, 2);
  assert.equal(result.status, "failed");
  assert.equal(result.pairwise.decision.unavailable, 2);
  assert.ok(
    result.calls
      .slice(2)
      .every((c) => c.status === "input_limit" && !c.attempted),
  );
});

test("the feasibility check counts distinct proposals only after admission", async () => {
  const { result } = await run({ options: { maxCalls: 7 } });
  assert.equal(result.status, "failed");
  assert.equal(result.callsUsed, 4);
  assert.equal(result.pairwise.decision.minimumAdditional, 5);
  const collapsed = await run({
    options: { maxCalls: 4 },
    handler: async function* () {
      yield normal(plan("same"));
    },
  });
  assert.equal(collapsed.result.status, "planned");
  assert.equal(collapsed.result.pairwise.decision.minimumAdditional, 0);
});

test("budgeted decisions preserve the order but return no query if a certificate is impossible", () => {
  assert.throws(() => decide(2, [], -1), RangeError);
  assert.throws(() => decide(2, [], 1.5), RangeError);
  assert.equal(decide(1, [], 0).winner, 0);
  for (const n of [2, 3, 4]) {
    const min = 2 * n - 3;
    assert.equal(decide(n, [], min - 1).next, undefined);
    assert.equal(decide(n, [], min).minimumAdditional, min);
    assert.deepEqual(decide(n, [], min).next, decide(n, []).next);
  }
  for (const [pattern, minimum] of [
    ["ATTuABAu-u-u", 2],
    ["TAATAA-AAAAA", 1],
    ["A-BBB-A-TBBB", 1],
    ["uuuu--uu----", 6],
    ["uuuuu-uu----", null],
  ]) {
    const chars = [...pattern];
    const cells = [];
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++) {
        for (const [a, b] of [
          [i, j],
          [j, i],
        ]) {
          const label = chars.shift();
          if (label !== "-")
            cells.push(
              vote(a, b, { A: "A", B: "B", T: "TIE", u: "unknown" }[label]),
            );
        }
      }
    assert.equal(decide(4, cells, 12).minimumAdditional, minimum);
    if (minimum === null) assert.equal(decide(4, cells, 12).next, undefined);
    else {
      assert.equal(decide(4, cells, minimum - 1).next, undefined);
      assert.deepEqual(decide(4, cells, minimum).next, decide(4, cells).next);
    }
  }
});

test("all failures stop even before all directions have been tried", async () => {
  const { result } = await run({
    handler: async function* (r) {
      yield normal(r.phase === "candidate" ? plan(r.role) : "invalid");
    },
  });
  assert.equal(result.callsUsed, 11);
  assert.equal(result.pairwise.decision.unavailable, 7);
  assert.equal(result.pairwise.decision.minimumAdditional, null);
  assert.equal(result.plan, undefined);
});

test("weighted scheduling normalizes positive lengths with exact half-up rounding", () => {
  assert.deepEqual(scaleBvcPairwiseCosts([]), []);
  assert.deepEqual(scaleBvcPairwiseCosts([1, 3, 1024]), [1, 2, 512]);
  assert.deepEqual(
    scaleBvcPairwiseCosts([4512395720392703, 9007199254740991]),
    [256, 512],
  );
  for (const invalid of [
    [0],
    [1.5],
    [NaN],
    [Infinity],
    [Number.MAX_SAFE_INTEGER + 1],
    new Array(3),
  ]) {
    assert.throws(() => scaleBvcPairwiseCosts(invalid), RangeError);
  }
  for (const bad of [[1], [1, 0, 1], [1, 1, 513], [1, 1, 0.5], new Array(3)]) {
    assert.throws(() => createBvcPairwiseScheduler(3, bad), RangeError);
  }
});

test("a weighted scheduler snapshots costs, retains the certificate, and respects feasibility", () => {
  const costs = [512, 1, 1];
  const choose = createBvcPairwiseScheduler(3, costs);
  costs.fill(1);
  assert.equal(choose([], 2).next, undefined);
  assert.notDeepEqual(choose([]).next, { left: 0, right: 1 });
  assert.deepEqual(createBvcPairwiseScheduler(3, [7, 7, 7])([]), decide(3, []));
  const a = [
    vote(0, 1, "A"),
    vote(1, 0, "B"),
    vote(0, 2, "A"),
    vote(2, 0, "B"),
  ];
  assert.equal(choose(a, 0).winner, 0);
});

test("the optional prompt policy records fixed prices before reading comparisons", async () => {
  const { result } = await run({
    count: 3,
    options: { pairwiseObjective: "prompt" },
    handler: async function* (r) {
      yield normal(
        r.phase === "candidate"
          ? plan(r.role) + (r.role === "Tester" ? "🧪".repeat(900) : "")
          : "TIE",
      );
    },
  });
  assert.equal(result.status, "planned");
  assert.equal(result.plan, plan("Developer"));
  const prices = result.pairwise.pairCosts;
  assert.equal(prices.length, 3);
  assert.ok(prices[0] < prices[1] && Math.max(...prices) === 512);
  await assert.rejects(
    run({ options: { pairwiseObjective: "estimated-bill" } }),
    RangeError,
  );
});

test("cancellation after a decisive vote excludes the result", async () => {
  const abort = new AbortController();
  const { result } = await run({
    count: 2,
    signal: abort.signal,
    onEvent: (e) => {
      if (e.type === "ballot") abort.abort();
    },
  });
  assert.equal(result.callsUsed, 3);
  assert.equal(result.status, "cancelled");
  assert.equal(result.plan, undefined);
});
