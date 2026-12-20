import assert from "node:assert/strict";
import test from "node:test";

import { selectBvcPatchByAgreement as pick } from "../dist/index.js";

test("a bridge patch beats either endpoint and a disjoint fourth", () => {
  const values = Object.freeze(["+foo", "-bar", "+foo\n-bar", "-quux"]);
  const { selected, ranking, priorityTie } = pick(values);
  assert.equal(selected, 2);
  assert.deepEqual(
    ranking.map((g) => g.agreement),
    [1, 0.5, 0.5, 0],
  );
  assert.equal(priorityTie, false);
  assert.deepEqual(ranking[0], { members: [2], changedLines: 2, agreement: 1 });
  assert.equal(JSON.stringify(ranking).includes("foo"), false);
});

test("normalizes line endings and trailing whitespace for duplicate support", () => {
  const r = pick(
    ["-one\n+two", "-one", "+two", "-one\r\n+two \r\n "],
    [3, 0, 1, 2],
  );
  assert.equal(r.selected, 3);
  assert.deepEqual(r.ranking[0].members, [3, 0]);
  assert.equal(r.ranking[1].agreement, 0.5);
  assert.equal(r.ranking.length, 3);
});

test("multiplicity precedes line evidence, each distinct body counts once", () => {
  const r = pick(["+common", "+common\n+other", "-z", "-z"]);
  assert.equal(r.selected, 2);
  assert.equal(r.ranking[0].agreement, 0);
  assert.equal(r.priorityTie, false);
});

test("signed, stripped, unique lines ignore space-prefixed file headers", () => {
  const r = pick([
    "--- a/a\n+++ b/a\n-x\n+ x  \n+\tx\n +y\n+  \n---x",
    "---x\n-x",
    "+x",
  ]);
  assert.equal(r.selected, 0);
  assert.equal(r.ranking[0].changedLines, 3);
  assert.equal(r.ranking[0].agreement, 1);
});

test("empty, whitespace and absent inputs abstain without inventing a winner", () => {
  assert.deepEqual(pick([null, " ", "\r\n", "\u001c"]), {
    selected: null,
    ranking: [],
    missing: [0, 1, 2, 3],
    priorityTie: false,
  });
  const result = pick(["", null, "+y"]);
  assert.equal(result.selected, 2);
  assert.equal(result.ranking[0].agreement, 0);
  assert.equal(result.priorityTie, false);
});

test("a tie among distinct diffs remains observable even at two candidates", () => {
  const r = pick(["-x\n+y", "+y\n-x"], [1, 0]);
  assert.equal(r.priorityTie, true);
  assert.equal(r.selected, 1);
  assert.equal(r.ranking[0].agreement, 1);
  const none = pick(["a", "b"]);
  assert.equal(none.selected, 0);
  assert.equal(none.priorityTie, true);
  assert.equal(none.ranking[0].agreement, 0);
});

test("Python splitlines and strip compatibility on Unicode input", () => {
  const result = pick(["+β\u0085+\u00a0α\u001d", "+α", "+β"]);
  assert.equal(result.selected, 0);
  assert.equal(result.ranking[0].agreement, 1);
  assert.equal(pick(["\uFEFF", " \t "]).selected, 0);
});

test("rational sum ties survive different addition orders", () => {
  const patches = ["+a", "+a\n+b\n+c", "+a\n+b\n+d", "+b"];
  const r = pick(patches, [2, 0, 3, 1]);
  assert.equal(r.selected, 2);
  assert.equal(r.priorityTie, true);
  assert.equal(r.ranking[0].agreement, 7 / 6);
});

test("reject malformed inputs, sparse arrays and ambiguous permutations", () => {
  for (const bad of [
    [],
    [null],
    null,
    ["a", "b", "c", "d", "e"],
    ["a", 4],
    new Array(2),
  ]) {
    assert.throws(() => pick(bad));
  }
  for (const order of [
    null,
    [],
    [0],
    [1, 1],
    [1, 0.5],
    [0, 2],
    [-1, 0],
    [, 1],
  ]) {
    assert.throws(() => pick(["+a", "+b"], order), RangeError);
  }
});
