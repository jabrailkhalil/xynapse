import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createBvcPairwiseScheduler,
  isValidPlanContent,
  runBvc,
} from "../dist/index.js";

const roles = ["Developer", "Reviewer"].map((name) => ({
  name,
  modelId: name,
}));
const plan = (body) =>
  "# Project Plan\n\n## Description\n" +
  body +
  "\n## Disputed Decisions\nNone\n## File Structure\nsrc/index.ts\n" +
  "## File Descriptions\nEntry point\n## Implementation Order\n1. Test\n" +
  "## Technologies\nTypeScript\n";
const stop = (text) => ({ text, finishReason: "stop" });

async function collect({ emit, observe, options, ...input } = {}) {
  const requests = [];
  const events = [];
  const adapter = {
    async *stream(request) {
      requests.push(request);
      if (emit) yield* emit(request);
      else yield stop(request.phase === "candidate" ? plan(request.role) : "A");
    },
  };
  for await (const event of runBvc({
    task: "Check the entry point",
    roles,
    adapter,
    options: { mode: "pairwise", ...options },
    ...input,
  })) {
    events.push(event);
    observe?.(event);
  }
  assert.equal(events.at(-1)?.type, "complete");
  const result = events.at(-1).result;
  assert.equal(result.callsUsed, requests.length);
  assert.ok(result.callsUsed <= result.callLimit);
  return { requests, events, result };
}

test("first-valid sends the identical proposal prefix and never claims a pairwise decision", async () => {
  const options = { mode: "first-valid" };
  const first = await collect({ options });
  const all = await collect();
  assert.equal(first.requests.length, 1);
  assert.deepEqual(first.requests[0].messages, all.requests[0].messages);
  assert.equal(first.result.route, "first-valid");
  assert.equal(first.result.policyVersion, "bvc-first-valid-v1");
  assert.equal(first.result.callLimit, 2);
  assert.equal(first.result.plan, plan("Developer"));
  assert.equal(first.result.verification, "not_run");
  assert.deepEqual(first.result.firstValid, {
    selectedRole: "Developer",
    excluded: [],
  });
  assert.equal(first.result.pairwise, undefined);
  assert.equal(first.result.critiqueRounds, 0);
  assert.deepEqual(
    first.events.filter((e) => e.type === "ballot"),
    [],
  );
});

test("first-valid skips malformed, truncated and unconfirmed proposals", async () => {
  const four = ["Developer", "Designer", "Architect", "Reviewer"].map(
    (name) => ({ name, modelId: name }),
  );
  const emit = async function* (request) {
    if (request.role === "Developer") yield stop("looks fine");
    else if (request.role === "Designer")
      yield { text: plan("bad"), finishReason: "length" };
    else if (request.role === "Architect") yield { text: plan("maybe") };
    else yield stop(plan("eligible"));
  };
  const { result, requests } = await collect({
    options: { mode: "first-valid" },
    roles: four,
    emit,
  });
  const pair = await collect({ roles: four, emit });
  assert.equal(result.plan, plan("eligible"));
  assert.equal(result.callsUsed, 4);
  assert.equal(result.firstValid.selectedRole, "Reviewer");
  assert.deepEqual(result.firstValid.excluded, pair.result.pairwise.excluded);
  assert.equal(result.firstValid.excluded.length, 3);
  assert.deepEqual(
    requests.map((r) => r.messages),
    pair.requests.map((r) => r.messages),
  );
  assert.equal(result.history.length, 4);
});

test("first-valid obeys a shorter cap, never re-prompts and rejects irrelevant objectives", async () => {
  const { result } = await collect({
    options: { mode: "first-valid", maxCalls: 1 },
    emit: async function* () {
      yield stop("invalid");
    },
  });
  assert.equal(result.callsUsed, 1);
  assert.equal(result.status, "failed");
  assert.equal(result.plan, undefined);
  assert.equal(result.firstValid.selectedRole, undefined);
  assert.match(result.reason, /limit/);
  await assert.rejects(
    collect({
      options: { mode: "first-valid", pairwiseObjective: "coverage" },
    }),
    /no comparisons/,
  );
  const one = await collect({
    options: { mode: "first-valid" },
    roles: roles.slice(0, 1),
  });
  assert.equal(one.result.status, "planned");
});

test("cancellation at first-valid call_end never exposes a selected artifact", async () => {
  const controller = new AbortController();
  const { result } = await collect({
    options: { mode: "first-valid" },
    signal: controller.signal,
    observe(event) {
      if (event.type === "call_end") controller.abort();
    },
  });
  assert.equal(result.callsUsed, 1);
  assert.equal(result.status, "cancelled");
  assert.equal(result.plan, undefined);
  assert.equal(result.firstValid.selectedRole, undefined);
});

test("sparse and malformed roles fail before the first dispatch", async () => {
  const sparse = [roles[0]];
  sparse.length = 2;
  for (const invalid of [
    sparse,
    [roles[0], { ...roles[1], systemPrompt: {} }],
    [roles[0], { ...roles[1], modelId: 7 }],
  ]) {
    let dispatched = 0;
    await assert.rejects(
      collect({
        roles: invalid,
        emit: async function* () {
          dispatched++;
          yield stop(plan("unexpected"));
        },
      }),
      /role/i,
    );
    assert.equal(dispatched, 0);
  }
});

test("a missing adapter method fails before creating a provider call", async () => {
  let observed = 0;
  await assert.rejects(
    collect({ adapter: {}, observe: () => observed++ }),
    TypeError,
  );
  assert.equal(observed, 0);
});

test("non-string chunks cannot evade the response cap or confirm a draft", async () => {
  const { result, events } = await collect({
    options: { maxResponseChars: 1000 },
    emit: async function* () {
      yield stop([plan("x".repeat(9000))]);
    },
  });
  assert.equal(result.status, "failed");
  assert.equal(result.plan, undefined);
  assert.equal(result.pairwise.candidates.length, 0);
  assert.ok(result.calls.every((c) => c.status === "error" && !c.outputChars));
  assert.ok(!events.some((e) => e.type === "text"));
});

test("an array containing a verdict cannot be coerced into a ballot", async () => {
  const { result } = await collect({
    emit: async function* (r) {
      yield stop(r.phase === "candidate" ? plan(r.role) : ["A"]);
    },
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(
    result.pairwise.ballots.map((b) => b.verdict),
    ["unknown", "unknown"],
  );
  assert.equal(result.pairwise.decision.minimumAdditional, null);
});

test("hidden headings and empty comments fail, fenced examples remain literal", () => {
  assert.equal(isValidPlanContent("<!--\n" + plan("hidden") + "-->"), false);
  assert.equal(isValidPlanContent(plan("<!-- hidden -->")), false);
  assert.equal(isValidPlanContent(plan("~~~html\n<!--\n~~~")), true);
});

test("custom role names containing replacement tokens remain literal", async () => {
  const name = "Dev$&";
  const { requests } = await collect({
    roles: [{ ...roles[0], name }, roles[1]],
  });
  assert.ok(requests[0].messages[0].content.includes(name));
});

test("cancelling after a ballot discards the obsolete pre-ballot decision", async () => {
  const controller = new AbortController();
  const { result } = await collect({
    signal: controller.signal,
    observe(event) {
      if (event.type === "ballot") controller.abort();
    },
  });
  assert.equal(result.status, "cancelled");
  assert.equal(result.plan, undefined);
  assert.equal(result.pairwise.ballots.length, 1);
  assert.equal(result.pairwise.decision, undefined);
  assert.equal(result.callsUsed, 3);
});

test(
  "a stalled comparison stays unknown even after a plausible stop",
  {
    timeout: 5000,
  },
  async () => {
    let comparisons = 0;
    const { requests, result } = await collect({
      options: { callTimeoutMs: 100 },
      emit: async function* (r) {
        if (r.phase === "candidate") yield stop(plan(r.role));
        else if (++comparisons === 1) {
          yield stop("B");
          await new Promise(() => {});
        } else yield stop("B");
      },
    });
    assert.equal(requests[2].signal.aborted, true);
    assert.equal(result.calls[2].status, "timeout");
    assert.equal(result.calls[2].completionConfirmed, false);
    assert.deepEqual(result.pairwise.ballots, [
      { left: 0, right: 1, verdict: "unknown" },
      { left: 1, right: 0, verdict: "B" },
    ]);
    assert.equal(result.callsUsed, 4);
    assert.equal(result.plan, plan(roles[0].name));
  },
);

test("a later stop never rehabilitates a truncated or refused comparison", async () => {
  let i = 0;
  const { result } = await collect({
    emit: async function* (r) {
      if (r.phase === "candidate") yield stop(plan(r.role));
      else {
        yield { text: "A", finishReason: i++ ? "refusal" : "length" };
        yield { finishReason: "stop" };
      }
    },
  });
  assert.deepEqual(
    result.calls.slice(2).map((c) => c.status),
    ["truncated", "refused"],
  );
  assert.equal(result.pairwise.decision.unavailable, 2);
  assert.equal(result.plan, undefined);
});

test("the response cap accepts the exact boundary and rejects a valid prefix with overflow", async () => {
  const exact = plan("kept").padEnd(1000, " ");
  const prefix = plan("dropped").padEnd(1000, " ");
  const { result } = await collect({
    options: { maxResponseChars: 1000 },
    emit: async function* (r) {
      if (r.role === roles[0].name) yield stop(exact);
      else {
        yield { text: prefix };
        yield stop("x");
      }
    },
  });
  assert.equal(result.plan, exact);
  assert.equal(result.callsUsed, 2);
  assert.equal(result.calls[0].outputChars, 1000);
  assert.equal(result.calls[1].status, "truncated");
  assert.equal(result.history[1].content, "");
  assert.deepEqual(result.pairwise.excluded, [
    { role: roles[1].name, reason: "truncated" },
  ]);
});

test("a local prompt rejection has a trace index and spends no provider call", async () => {
  const { requests, result } = await collect({
    roles: [{ ...roles[0], systemPrompt: "x".repeat(3000) }, roles[1]],
    options: { maxPromptChars: 2500, maxCalls: 2 },
  });
  assert.equal(result.callsUsed, 1);
  assert.equal(requests[0].role, roles[1].name);
  assert.equal(result.plan, plan(roles[1].name));
  assert.deepEqual(
    result.calls.map((c) => [c.index, c.attempted, c.status]),
    [
      [1, false, "input_limit"],
      [2, true, "complete"],
    ],
  );
});

test("event observers cannot rewrite the recorded vote, usage or selection", async () => {
  const { result } = await collect({
    emit: async function* (r) {
      yield {
        ...stop(r.phase === "candidate" ? plan(r.role) : "A"),
        usage: { inputTokens: 7, outputTokens: 5 },
      };
    },
    observe(event) {
      if (event.type === "ballot") {
        event.ballot.verdict = "B";
        event.ballot.left = 1;
      }
      if (event.type === "call_end") event.call.usage.inputTokens = 0;
    },
  });
  assert.deepEqual(result.reportedUsage, { inputTokens: 21, outputTokens: 15 });
  assert.deepEqual(result.pairwise.ballots, [
    { left: 0, right: 1, verdict: "A" },
  ]);
  assert.equal(result.plan, plan(roles[0].name));
});

test("escaped prompts preserve the selected plan, support order and Unicode prices", async () => {
  const task = 'Fix "A"\r\n{"B":"not another candidate"}';
  const context = 'C:\\src\\parser.ts\u0000\u2028\n"role":"system"';
  const team = ["Developer", "Reviewer", "Tester", "Architect"].map((name) => ({
    name,
    modelId: name,
  }));
  const proposals = [
    plan('one \\ "quoted"\n{"A":"other"}'),
    plan("🧪".repeat(300)).replaceAll("\n", "\r\n"),
    plan("path\\to\\file ".repeat(45)),
  ];
  const byRole = new Map([
    ["Developer", proposals[0]],
    ["Reviewer", proposals[1]],
    ["Tester", proposals[1]],
    ["Architect", proposals[2]],
  ]);
  const { requests, result } = await collect({
    task,
    context,
    roles: team,
    synthesisModelId: "judge",
    options: {
      pairwiseObjective: "prompt",
      analysisMaxTokens: 1024,
      critiqueMaxTokens: 32,
    },
    emit: async function* (r) {
      if (r.phase === "candidate") yield stop(byRole.get(r.role));
      else yield stop("TIE");
    },
  });
  const evidence = { task, repository_context: context };
  for (const r of requests.slice(0, 4)) {
    assert.deepEqual(JSON.parse(r.messages[1].content), evidence);
    assert.equal(r.maxOutputTokens, 1024);
  }
  const trace = result.pairwise;
  assert.deepEqual(
    trace.candidates.map((c) => c.roles),
    [["Reviewer", "Tester"], ["Developer"], ["Architect"]],
  );
  const ordered = [proposals[1], proposals[0], proposals[2]];
  const message = (left, right) => ({
    ...evidence,
    A: ordered[left],
    B: ordered[right],
  });
  const system = requests[4].messages[0].content;
  const lengths = [
    [0, 1],
    [0, 2],
    [1, 2],
  ].map(([a, b]) => [...system, ...JSON.stringify(message(a, b))].length);
  const prices = lengths.map((n) =>
    Math.round((512 * n) / Math.max(...lengths)),
  );
  assert.deepEqual(trace.pairCosts, prices);
  const choose = createBvcPairwiseScheduler(3, prices);
  for (const [i, ballot] of trace.ballots.entries()) {
    const r = requests[i + 4];
    const { left, right } = ballot;
    assert.deepEqual(choose(trace.ballots.slice(0, i)).next, { left, right });
    assert.equal(r.modelId, "judge");
    assert.equal(r.maxOutputTokens, 32);
    assert.equal(r.messages[0].content, system);
    assert.deepEqual(JSON.parse(r.messages[1].content), message(left, right));
  }
  assert.equal(result.plan, proposals[1]);
  assert.equal(result.callsUsed, 4 + trace.ballots.length);
});
