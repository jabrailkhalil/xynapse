/**
 * Model-free ranking for *already generated* unified diffs.
 *
 * This is a lexical heuristic. It does not parse a complete diff, apply a
 * patch, execute tests or certify correctness. No path or patch is returned.
 */
export interface BvcPatchGroup {
  /** Input indices in caller priority order. The first is representative. */
  readonly members: readonly number[];
  /** Count of distinct signed, trimmed lines. Locations are ignored. */
  readonly changedLines: number;
  /** Sum of Jaccard similarities to other distinct groups. Informational. */
  readonly agreement: number;
}

export interface BvcPatchSelection {
  /** Index in the original array. Null means no nonempty patch. */
  readonly selected: number | null;
  /** Descending multiplicity, then agreement, then caller priority. */
  readonly ranking: readonly BvcPatchGroup[];
  /** Input indices that were absent or empty after normalization. */
  readonly missing: readonly number[];
  /** True when priority alone distinguishes the top two distinct groups. */
  readonly priorityTie: boolean;
}

// Match Python's Unicode whitespace and splitlines semantics used for the
// archived comparator. JavaScript trim() differs on U+FEFF and U+001C-1F.
const whitespace = /[\p{White_Space}\u001c-\u001f]/u;
const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u;

function trimEnd(text: string) {
  let end = text.length;
  while (end && whitespace.test(text[end - 1])) end--;
  return text.slice(0, end);
}

function changes(patch: string) {
  const lines = new Set<string>();
  for (const line of patch.split(lineBreak)) {
    const sign = line[0];
    if (sign !== "+" && sign !== "-") continue;
    if (line.startsWith("+++ ") || line.startsWith("--- ")) continue;
    let start = 1;
    while (start < line.length && whitespace.test(line[start])) start++;
    const value = trimEnd(line.slice(start));
    if (value) lines.add(sign + value);
  }
  return lines;
}

interface Rational {
  num: bigint;
  den: bigint;
}

function similarity(a: Set<string>, b: Set<string>): Rational {
  let common = 0;
  for (const s of a) if (b.has(s)) common++;
  return { num: BigInt(common), den: BigInt(a.size + b.size - common || 1) };
}

function add(a: Rational, b: Rational): Rational {
  return { num: a.num * b.den + b.num * a.den, den: a.den * b.den };
}

function compare(a: Rational, b: Rational) {
  const diff = a.num * b.den - b.num * a.den;
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

/**
 * Rank two to four sources, optionally with a fixed permutation for ties.
 * Repeated patches count once in the similarity sum. An exact duplicate
 * contributes to multiplicity even if it came from a correlated generator.
 */
export function selectBvcPatchByAgreement(
  patches: readonly (string | null)[],
  priority?: readonly number[],
): BvcPatchSelection {
  if (!Array.isArray(patches) || patches.length < 2 || patches.length > 4)
    throw new RangeError("Expected 2–4 patches");
  const order = priority === undefined ? Array.from(patches.keys()) : priority;
  if (
    !Array.isArray(order) ||
    order.length !== patches.length ||
    new Set(order).size !== patches.length ||
    Array.from(order).some(
      (i) => !Number.isInteger(i) || i < 0 || i >= patches.length,
    )
  )
    throw new RangeError("Priority must be a permutation of all input indices");

  const duplicates = new Map<string, number[]>();
  const missing: number[] = [];
  for (const i of order) {
    const raw = patches[i];
    if (raw !== null && typeof raw !== "string")
      throw new TypeError("Each patch must be a string or null");
    const patch = raw === null ? "" : trimEnd(raw.replaceAll("\r\n", "\n"));
    if (!patch) {
      missing.push(i);
      continue;
    }
    const group = duplicates.get(patch);
    if (group) group.push(i);
    else duplicates.set(patch, [i]);
  }
  const groups = Array.from(duplicates, ([patch, members]) => ({
    members,
    lines: changes(patch),
    score: { num: 0n, den: 1n },
  }));
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const pair = similarity(groups[i].lines, groups[j].lines);
      groups[i].score = add(groups[i].score, pair);
      groups[j].score = add(groups[j].score, pair);
    }
  }
  type Group = (typeof groups)[number];
  const rank = (a: Group, b: Group) =>
    b.members.length - a.members.length || compare(b.score, a.score);
  // Stable sort preserves explicit priority on exact rational ties.
  groups.sort(rank);
  return {
    selected: groups[0]?.members[0] ?? null,
    ranking: groups.map(({ members, lines, score }) => ({
      members,
      changedLines: lines.size,
      agreement: Number(score.num) / Number(score.den),
    })),
    missing,
    priorityTie: groups.length > 1 && rank(groups[0], groups[1]) === 0,
  };
}
