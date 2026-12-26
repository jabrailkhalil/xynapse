/** Replay one fixed table. Every limit here counts comparisons only. */
import assert from "node:assert/strict";
import {
  createBvcPairwiseScheduler,
  decideBvcBudgetedPairwise,
  decideBvcGuardedPairwise,
  decideBvcPairwise,
  scaleBvcPairwiseCosts,
} from "@xynapse/bvc";

// Each row is the left candidate, each column the right candidate.
// A means left wins, B means right wins. Never query the diagonal.
const answers = [
  [null, "TIE", "TIE"],
  ["B", null, "A"],
  ["B", "A", null],
];
const n = answers.length;
const prices = scaleBvcPairwiseCosts([100, 300, 150]); // 01, 02, 12
const schedules = {
  calls: (votes, left) => decideBvcPairwise(n, votes, left),
  coverage: (votes, left) => decideBvcBudgetedPairwise(n, votes, left),
  guarded: (votes, left) => decideBvcGuardedPairwise(n, votes, left),
  priced: createBvcPairwiseScheduler(n, prices),
};

function replay(schedule, cap) {
  // Start fresh for each run. In particular, guarded accepts only its own prefix.
  const ballots = [];
  for (;;) {
    const step = schedule(ballots, cap - ballots.length);
    if (!step.next) {
      return {
        winner: step.winner ?? null, // Candidate zero is a valid winner.
        ballots,
        minimumAdditional: step.minimumAdditional,
      };
    }
    const { left, right } = step.next;
    ballots.push({ left, right, verdict: answers[left][right] });
  }
}

for (const [name, schedule] of Object.entries(schedules)) {
  const full = replay(schedule, 6);
  const capped = replay(schedule, 4);
  assert.equal(full.winner, 0);
  assert.equal(capped.winner, ["calls", "priced"].includes(name) ? null : 0);
  console.log(JSON.stringify({ name, full, capped }));
}

// A failed direction still counts against the cap. The reverse can suffice.
const failed = [{ left: 0, right: 1, verdict: "unknown" }];
const step = decideBvcPairwise(2, failed, 1);
assert.deepEqual(step.next, { left: 1, right: 0 });
const reverse = { ...step.next, verdict: "B" };
assert.equal(decideBvcPairwise(2, [...failed, reverse], 0).winner, 0);
const missing = { ...step.next, verdict: "unknown" };
const abstention = decideBvcPairwise(2, [...failed, missing], 0);
assert.equal(abstention.minimumAdditional, null);
assert.equal(abstention.winner, undefined);
