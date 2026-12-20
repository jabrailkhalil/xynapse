/** Offline, no SDK install required when run inside the extracted package. */
import assert from "node:assert/strict";
import { decideBvcKnownCapPairwise } from "../dist/index.js";

const prefix = [
  { left: 0, right: 1, verdict: "A" },
  { left: 0, right: 2, verdict: "A" },
  { left: 1, right: 0, verdict: "A" },
];
const atFour = decideBvcKnownCapPairwise(3, 4, prefix);
const atFive = decideBvcKnownCapPairwise(3, 5, prefix);
assert.deepEqual(atFour.next, { left: 2, right: 0 });
assert.deepEqual(atFive.next, { left: 1, right: 2 });
const decision = decideBvcKnownCapPairwise(3, 4, [
  ...prefix,
  { ...atFour.next, verdict: "B" },
]);
assert.equal(decision.winner, 0);
console.log({ atFour: atFour.next, atFive: atFive.next, winner: decision.winner });
