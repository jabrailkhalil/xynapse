/** A valid-looking draft can lack a confirmed end. No provider is needed. */
import assert from "node:assert/strict";
import { runBvc } from "@xynapse/bvc";

const plan = `# Project Plan

## Description
Preserve zero when applying defaults.

## Disputed Decisions
Only null or undefined should trigger a fallback.

## File Structure
src/parse.ts and test/parse.test.ts

## File Descriptions
The parser reads the value. The tests cover missing values and zero.

## Implementation Order
1. Add a regression test for zero and a control for null.
2. Use a nullish check in the parser.
3. Run the parser suite and review the diff.

## Technologies
TypeScript and the existing test runner.`;

const roles = ["Architect", "Developer", "Tester"].map((name) => ({
  name,
  modelId: "offline",
}));
const adapter = {
  async *stream({ phase, role }) {
    assert.equal(phase, "candidate");
    yield { text: plan };
    // Simulate missing terminal metadata on the first attempt.
    if (role === "Developer") yield { finishReason: "stop" };
  },
};

for (const maxCalls of [1, roles.length]) {
  let result;
  for await (const event of runBvc({
    task: "Keep zero when parsing numeric defaults",
    roles,
    adapter,
    options: { mode: "first-valid", maxCalls },
  })) {
    if (event.type === "complete") result = event.result;
  }
  assert.equal(result.verification, "not_run");
  assert.deepEqual(result.firstValid.excluded, [
    { role: "Architect", reason: "unconfirmed" },
  ]);
  assert.equal(result.status, maxCalls === 1 ? "failed" : "planned");
  assert.equal(result.callsUsed, maxCalls === 1 ? 1 : 2);
  assert.equal(result.plan, maxCalls === 1 ? undefined : plan);
  assert.equal(
    result.firstValid.selectedRole,
    maxCalls === 1 ? undefined : "Developer",
  );
  console.log(
    JSON.stringify({
      maxCalls,
      callsUsed: result.callsUsed,
      status: result.status,
      ...result.firstValid,
    }),
  );
}
