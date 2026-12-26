import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

function run(name) {
  const script = fileURLToPath(
    new URL(`../examples/${name}.mjs`, import.meta.url),
  );
  return execFileSync(process.execPath, [script], {
    encoding: "utf8",
    timeout: 15_000,
  }).trim();
}

function rows(name) {
  return run(name)
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}

test("the public entry point produces an offline council plan", () => {
  const result = JSON.parse(run("offline"));
  assert.equal(result.status, "planned");
  assert.equal(result.route, "council");
  assert.equal(result.verification, "not_run");
  assert.ok(result.plan.startsWith("# Project Plan"));
});

test("first-valid skips an unconfirmed proposal within its cap", () => {
  const [short, full] = rows("first-valid");
  assert.equal(short.status, "failed");
  assert.equal(short.callsUsed, 1);
  assert.equal(full.selectedRole, "Developer");
  assert.equal(full.callsUsed, 2);
});

test("the pairwise example distinguishes a winner from early abstention", () => {
  const [full, short] = rows("pairwise");
  assert.equal(full.decision.winner, 0);
  assert.deepEqual(full.selected, ["Developer"]);
  assert.equal(short.selected, null);
  assert.equal(short.ballots.length, 0);
  assert.equal(short.decision.minimumAdditional, 3);
});

test("schedules can differ in coverage while preserving the full winner", () => {
  const results = rows("schedules");
  assert.deepEqual(
    results.map((row) => row.name),
    ["calls", "coverage", "guarded", "priced"],
  );
  assert.deepEqual(
    results.map((row) => row.full.winner),
    [0, 0, 0, 0],
  );
  assert.deepEqual(
    results.map((row) => row.capped.winner),
    [null, 0, 0, null],
  );
  for (const { capped } of results) assert.ok(capped.ballots.length <= 4);
});
