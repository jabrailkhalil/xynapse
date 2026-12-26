/** Deterministic three-plan demonstration. No model or credential needed. */
import assert from "node:assert/strict";
import { runBvc, decideBvcPairwise } from "@xynapse/bvc";

const ideas = {
  Developer: "Default only for null and undefined using ??",
  Reviewer: "Distinguish nullish inputs with an explicit conditional",
  Tester: "Preserve the current value when it is a finite number",
};
const plans = Object.values(ideas).map(
  (idea) => `# Project Plan

## Description
Preserve 0 while applying defaults to missing numeric values.

## Disputed Decisions
${idea}.

## File Structure
src/parse.ts and test/parse.test.ts

## File Descriptions
The parser supplies defaults and the test checks boundary values.

## Implementation Order
1. Add tests for 0, null, and undefined.
2. Update the fallback and run the test suite.

## Technologies
TypeScript.`,
);
const roles = Object.keys(ideas).map((name) => ({ name, modelId: "offline" }));
const adapter = {
  async *stream(request) {
    if (request.phase === "candidate") {
      const i = roles.findIndex((r) => r.name === request.role);
      yield { text: plans[i], finishReason: "stop" };
      return;
    }
    assert.equal(request.phase, "comparison");
    const { A, B } = JSON.parse(request.messages[1].content);
    // A fake fixed judge always ranks plans[0] above plans[1] above plans[2].
    // The true winner stays the same when left and right are swapped.
    assert.ok(plans.includes(A) && plans.includes(B) && A !== B);
    yield {
      text: plans.indexOf(A) < plans.indexOf(B) ? "A" : "B",
      finishReason: "stop",
    };
  },
};

for (const maxCalls of [9, 5]) {
  for await (const event of runBvc({
    task: "Preserve a legitimate numeric zero in parse.ts",
    roles,
    adapter,
    options: { mode: "pairwise", maxCalls, critiqueMaxTokens: 64 },
  })) {
    if (event.type !== "complete") continue;
    const r = event.result;
    const { candidates, ballots, decision } = r.pairwise;
    assert.equal(r.verification, "not_run");
    assert.equal(r.usageComplete, false);
    assert.deepEqual(
      decideBvcPairwise(candidates.length, ballots, maxCalls - r.callsUsed),
      decision,
    );
    if (maxCalls === 9) {
      assert.equal(r.plan, plans[0]);
      assert.ok(r.callsUsed < 9);
    } else {
      assert.equal(r.plan, undefined);
      assert.equal(r.callsUsed, 3);
      assert.equal(decision.minimumAdditional, 3);
    }
    console.log(
      JSON.stringify({
        maxCalls,
        calls: r.callsUsed,
        ballots,
        decision,
        selected:
          decision.winner === undefined
            ? null
            : candidates[decision.winner].roles,
        verification: r.verification,
      }),
    );
  }
}
