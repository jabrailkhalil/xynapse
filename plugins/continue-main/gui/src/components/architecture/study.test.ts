import { describe, expect, it } from "vitest";
import {
  decideBvcKnownCapPairwise,
  type BvcBallot,
} from "../../../../packages/bvc/src/pairwise";
import {
  aggregate,
  prefixBounds,
  rate,
  savings,
  priorityMatters,
} from "./voteMetrics";
import record from "./study.record.json";
import { routeEdges } from "./DependencyGraph";
import { example } from "./blueprint";

describe("The public study reproduces the real BVC planner", () => {
  for (const model of record.models) {
    it(
      model.name +
        " has all directed votes and the same winner at the stop and at the end",
      () => {
        expect(model.cases.length).toBe(16);
        for (const [caseIndex, test] of model.cases.entries()) {
          const n = record.tasks[caseIndex].options.length;
          const table = test.votes;
          expect(table.length).toBe(n * (n - 1));
          expect(new Set(table.map((v) => v.left * n + v.right)).size).toBe(
            table.length,
          );
          const ballots: BvcBallot[] = [];
          for (let i = 0; i < test.used; i++) {
            const decision = decideBvcKnownCapPairwise(
              n,
              table.length,
              ballots,
            );
            expect(decision.winner).toBeUndefined();
            expect(
              savings({ decision, cap: table.length, ballots }),
            ).toBeNull();
            expect(prefixBounds(n, table.slice(0, i))).toEqual(decision.bounds);
            const { left, right, verdict } = table[i];
            expect(decision.next).toEqual({ left, right });
            expect(["A", "B", "TIE", "unknown"]).toContain(verdict);
            ballots.push({
              left,
              right,
              verdict: verdict as BvcBallot["verdict"],
            });
          }
          const stop = decideBvcKnownCapPairwise(n, table.length, ballots);
          expect(stop.winner).toBe(test.winner);
          expect(stop.bounds).toEqual(
            prefixBounds(n, table.slice(0, test.used)),
          );
          const final = prefixBounds(n, table);
          expect(final.every((s) => s.lower === s.upper)).toBe(true);
          const best = Math.max(...final.map((s) => s.lower));
          expect(final.findIndex((s) => s.lower === best)).toBe(test.winner);
          expect(
            savings({ decision: stop, cap: table.length, ballots }),
          ).toEqual({
            full: table.length,
            used: test.used,
            saved: table.length - test.used,
          });
        }
      },
    );
  }
  it("uses a pooled denominator and both input and output tokens", () => {
    const [local, cloud] = record.models.map((m) => aggregate(m.cases));
    expect(local).toMatchObject({
      total: 16,
      full: 114,
      used: 93,
      matched: 16,
      allTokens: 48012,
      usedTokens: 39171,
    });
    expect(cloud).toMatchObject({
      total: 16,
      full: 114,
      used: 76,
      matched: 16,
      allTokens: 43401,
      usedTokens: 28842,
    });
    expect(rate(cloud.saved, cloud.full)).toBe("33,3");
  });
  it("preserves an unresolved direction and distinguishes the tie boundary", () => {
    expect(
      prefixBounds(2, [{ left: 0, right: 1, verdict: "unknown", tokens: 1 }]),
    ).toEqual(prefixBounds(2, []));
    const selected = record.models[1].cases[15];
    expect(
      priorityMatters(prefixBounds(4, selected.votes.slice(0, 5)), 1),
    ).toBe(true);
    expect(priorityMatters(prefixBounds(4, selected.votes), 1)).toBe(false);
  });
  it("draws exactly the DAG edges, routing a long edge around the intervening row", () => {
    const { steps } = example();
    steps[3].after.push(1);
    const boxes = [
      new DOMRect(10, 0, 180, 48),
      new DOMRect(10, 75, 85, 70),
      new DOMRect(105, 75, 85, 70),
      new DOMRect(10, 172, 180, 48),
    ];
    const paths = routeEdges(steps, boxes, new DOMRect(0, 0, 200, 220));
    expect(paths.map((p) => [p.from, p.to])).toEqual([
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [0, 3],
    ]);
    expect(paths.at(-1)?.path).toContain("H9");
    expect(paths.every((p) => !p.path.includes("NaN"))).toBe(true);
  });
});
