import { guardData } from "./guardData.js";
import { knownData } from "./knownData.js";
import type { BvcBallot, BvcComparison } from "./pairwise.js";

const verdicts = ["A", "TIE", "B", "unknown"];
const cache = new Map<number, Uint8Array>();

function machine(size: number, cap?: number): Uint8Array {
  // 0..12 index fixed caps. 15 selects the full-budget policy.
  const key = size * 16 + (cap ?? 15);
  const cached = cache.get(key);
  if (cached) return cached;
  const raw = atob(cap === undefined ? guardData[size] : knownData[size][cap]);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  cache.set(key, data);
  return data;
}

/** Follow the compiled policy only on its own ordered prefixes.
 * The caller determines winner or abstention from the usual bounds.
 * With no cap this is the original full-budget policy. A supplied
 * cap selects the corresponding independent graph for the entire run. */
export function guardQuery(
  size: number,
  ballots: readonly BvcBallot[],
  cap?: number,
): BvcComparison | undefined {
  if (!Number.isInteger(size) || size < 1 || size > 4)
    throw new RangeError("Expected 1 to 4 BVC candidates");
  if (!Array.isArray(ballots) || ballots.length > size * (size - 1))
    throw new RangeError("Invalid BVC ballot list");

  if (
    cap !== undefined &&
    (!Number.isInteger(cap) ||
      cap < 0 ||
      cap > size * (size - 1) ||
      ballots.length > cap)
  )
    throw new RangeError("Invalid BVC comparison cap or prefix");
  const data = machine(size, cap);
  let id = data.length / 9;
  if (!id && ballots.length)
    throw new Error("Ballot after the BVC guard stopped");
  for (let step = 0; id; step++) {
    const start = 9 * (id - 1);
    // Directed order 01, 10, 02, 20, ... with lower endpoint first.
    const query = data[start];
    if (query >= size * (size - 1))
      throw new Error("Invalid BVC guard direction");
    let a = 0;
    let offset = query >> 1;
    while (offset >= size - a - 1) {
      offset -= size - a - 1;
      a++;
    }
    const b = a + 1 + offset;
    const left = query & 1 ? b : a;
    const right = query & 1 ? a : b;
    if (step === ballots.length) return { left, right };
    const vote = ballots[step];
    if (!vote || vote.left !== left || vote.right !== right)
      throw new Error("Ballots do not follow the BVC guard policy");
    const digit = verdicts.indexOf(vote.verdict);
    if (digit < 0) throw new Error("Invalid BVC verdict");
    const p = start + 1 + 2 * digit;
    id = data[p] | (data[p + 1] << 8);
    if (!id && step + 1 !== ballots.length)
      throw new Error("Ballot after the BVC guard stopped");
  }
  return undefined;
}
