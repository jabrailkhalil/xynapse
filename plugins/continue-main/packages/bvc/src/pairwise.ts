import { guardQuery } from "./guardPolicy.js";

/** Comparison order only. All objectives use the same winner certificate. */
export type BvcPairwiseObjective =
  | "calls"
  | "prompt"
  | "coverage"
  | "guarded"
  | "known";

/** A and B refer to presentation order. An unavailable vote is never a tie. */
export type BvcVerdict = "A" | "B" | "TIE" | "unknown";

export interface BvcComparison {
  left: number;
  right: number;
}

export interface BvcBallot extends BvcComparison {
  verdict: BvcVerdict;
}

export interface BvcScoreBound {
  lower: number;
  upper: number;
}

export interface BvcPairwiseDecision {
  /** Immutable priority order: lower index wins a tied score. */
  bounds: BvcScoreBound[];
  /** Equals the winner of every completion, not a correctness judgment. */
  winner?: number;
  next?: BvcComparison;
  fullComparisons: number;
  unavailable: number;
  /** Best-case additional valid judgments under a cap or the guarded order.
   * null means that no future answers could make the outcome decisive. */
  minimumAdditional?: number | null;
}

export interface BvcPairwiseTrace {
  /** Index into the score table. Identical artifacts share one entry. */
  candidates: { roles: string[] }[];
  excluded: { role: string; reason: string }[];
  ballots: BvcBallot[];
  /** Original comparison cap, excluding proposal calls, for the known order. */
  comparisonCap?: number;
  /** Original replies remain in history when heading repair is enabled. */
  normalizedRoles?: string[];
  /** Optional symmetric integer prompt-size costs in upper-triangle order. */
  pairCosts?: number[];
  /** Omitted for the default minimum-expected-calls schedule. */
  objective?: Exclude<BvcPairwiseObjective, "calls">;
  /** Absent if no proposal was eligible or selection was cancelled. */
  decision?: BvcPairwiseDecision;
}

export function parseBvcVerdict(content: string): BvcVerdict {
  const vote = content.trim();
  return vote === "A" || vote === "B" || vote === "TIE" ? vote : "unknown";
}

/** Group exact strings only. A host should first remove ineligible proposals. */
export function groupBvcCandidates<T extends { content: string }>(
  proposals: readonly T[],
): T[][] {
  const groups = new Map<string, T[]>();
  for (const proposal of proposals) {
    if (!proposal.content.trim()) throw new Error("Empty BVC candidate");
    const group = groups.get(proposal.content);
    if (group) group.push(proposal);
    else groups.set(proposal.content, [proposal]);
  }
  // Stable sort leaves first appearance as the secondary tie-break.
  return Array.from(groups.values()).sort((a, b) => b.length - a.length);
}

/**
 * Each unordered pair has nine states:
 *   0       no observed vote
 *   1..3    one vote, 0..2 points to the higher-priority candidate
 *   4..8    two votes, 0..4 total points to that candidate
 * Presentation order is tracked separately to prevent duplicate requests.
 * The scheduler's prior is symmetric under reversal. It is not used for
 * certification. No transitivity, independence or model calibration is
 * needed for the score bounds.
 */
const observations = [0, 1, 1, 1, 2, 2, 2, 2, 2];
const points = [0, 0, 1, 2, 0, 1, 2, 3, 4];

interface Pair {
  a: number;
  b: number;
  place: number;
  price: number;
}

function readBounds(
  code: number,
  pairs: Pair[],
  lower: number[],
  upper: number[],
): number {
  lower.fill(0);
  upper.fill(0);
  let outstanding = 0;
  for (const { a, b } of pairs) {
    const digit = code % 9;
    code = Math.floor(code / 9);
    const known = observations[digit];
    const left = points[digit];
    const right = 2 * known - left;
    const free = 2 - known;
    lower[a] += left;
    lower[b] += right;
    upper[a] += left + 2 * free;
    upper[b] += right + 2 * free;
    outstanding += free;
  }
  return outstanding;
}

function certifiedWinner(lower: number[], upper: number[]): number | undefined {
  let leader = 0;
  for (let i = 1; i < lower.length; i++) {
    if (lower[i] > lower[leader]) leader = i;
  }
  for (let i = 0; i < upper.length; i++) {
    if (i === leader) continue;
    if (upper[i] > lower[leader] || (upper[i] === lower[leader] && i < leader))
      return undefined;
  }
  return leader;
}

/**
 * Exact finite-horizon scheduling with a small, explicit design prior:
 * P(loss, draw, win) = (.4, .2, .4) on the first observation. On reversal
 * the canonical outcome repeats with probability .5, otherwise resample.
 * Conditional weights have denominator 10. Values in the table are scaled
 * by 10^remaining. All finite values are exact integers, at most
 * 512 * 12 * 10^12, below Number.MAX_SAFE_INTEGER.
 */
function continuation(values: Float64Array, code: number, pair: Pair): number {
  const d = Math.floor(code / pair.place) % 9;
  if (d >= 4) return Infinity;
  const start = code + (d === 0 ? 1 : 3) * pair.place;
  const loss = values[start];
  const draw = values[start + pair.place];
  const win = values[start + 2 * pair.place];
  const base = 2 * loss + draw + 2 * win;
  if (!d) return 2 * base;
  return base + 5 * (d === 1 ? loss : d === 2 ? draw : win);
}

function buildCosts(size: number, pairs: Pair[]): Float64Array {
  // At four candidates this visits 9^6 states and uses about 4 MiB.
  // Every valid observation strictly increases the packed state.
  const costs = new Float64Array(9 ** pairs.length);
  const lower = new Array<number>(size);
  const upper = new Array<number>(size);
  for (let code = costs.length - 1; code >= 0; code--) {
    const remaining = readBounds(code, pairs, lower, upper);
    if (certifiedWinner(lower, upper) !== undefined) continue;
    let best = Infinity;
    const scale = 10 ** remaining;
    for (const pair of pairs) {
      best = Math.min(
        best,
        pair.price * scale + continuation(costs, code, pair),
      );
    }
    costs[code] = best;
  }
  return costs;
}

const costsBySize = new Map<number, Float64Array>();

/**
 * Along every path with valid answers, outstanding directions minus
 * remaining budget is constant. One Bellman sweep at a fixed shortfall
 * suffices. Both probability and expected calls are scaled by 10^remaining.
 * The two temporary arrays are released after building the policy.
 */
function buildCoverage(
  size: number,
  pairs: Pair[],
  shortfall: number,
): Uint8Array {
  const choice = new Uint8Array(9 ** pairs.length);
  const success = new Float64Array(choice.length);
  const calls = new Float64Array(choice.length);
  const lower = new Array<number>(size);
  const upper = new Array<number>(size);
  for (let code = choice.length - 1; code >= 0; code--) {
    const remaining = readBounds(code, pairs, lower, upper);
    if (remaining < shortfall) continue;
    const unit = 10 ** remaining;
    if (certifiedWinner(lower, upper) !== undefined) {
      success[code] = unit;
      continue;
    }
    if (remaining === shortfall) continue;
    // Abstention is the cost-zero option when success cannot be reached.
    for (let j = 0; j < pairs.length; j++) {
      const pair = pairs[j];
      const mass = continuation(success, code, pair);
      if (!Number.isFinite(mass) || mass < success[code]) continue;
      const expense = unit + continuation(calls, code, pair);
      if (mass > success[code] || expense < calls[code]) {
        success[code] = mass;
        calls[code] = expense;
        choice[code] = j + 1;
      }
    }
  }
  return choice;
}

// At most seven nontrivial shortfalls at size four, one byte per state each.
const policies = new Map<number, Uint8Array>();

interface Pricing {
  weights: number[];
  values?: Float64Array;
}

export type BvcPairwiseScheduler = (
  ballots: readonly BvcBallot[],
  remainingCalls?: number,
) => BvcPairwiseDecision;

/** Reuse one scheduler throughout a council. Prices must be fixed in
 * advance, symmetric in presentation order, and supplied in ascending
 * (i,j) order for i < j. Six entries at most. Only unit-cost tables are
 * globally cached. Dropping the returned function releases its table. */
export function createBvcPairwiseScheduler(
  size: number,
  costs: readonly number[],
): BvcPairwiseScheduler {
  if (!Number.isInteger(size) || size < 1 || size > 4)
    throw new RangeError("Pairwise BVC requires 1–4 candidates");
  if (!Array.isArray(costs) || costs.length !== (size * (size - 1)) / 2)
    throw new RangeError("Supply one BVC price per unordered pair");
  const weights = Array.from(costs);
  if (weights.some((x) => !Number.isInteger(x) || x < 1 || x > 512))
    throw new RangeError("BVC prices must be integers between 1 and 512");
  const pricing: Pricing | undefined = weights.every((x) => x === weights[0])
    ? undefined
    : { weights };
  return (ballots, remainingCalls) =>
    decide(size, ballots, remainingCalls, pricing);
}

/** Round nonzero proxy costs to a bounded 1..512 integer scale. */
export function scaleBvcPairwiseCosts(lengths: readonly number[]): number[] {
  if (
    !Array.isArray(lengths) ||
    lengths.length > 6 ||
    Array.from(lengths).some((x) => !Number.isSafeInteger(x) || x < 1)
  )
    throw new RangeError("Expected up to six positive integer costs");
  if (!lengths.length) return [];
  const maximum = BigInt(Math.max(...lengths));
  return lengths.map((x) =>
    Math.max(1, Number((1024n * BigInt(x) + maximum) / (2n * maximum))),
  );
}

/**
 * Fewest additional observations that COULD certify any candidate.
 * Failed directions stay in upper bounds but cannot be queried again.
 * Only the at-most-three-rivals case uses this closed form. The tests
 * cover the effect of unfinished votes on the remaining comparison cost.
 */
function distance(
  bounds: BvcScoreBound[],
  pairs: Pair[],
  seen: ReadonlyMap<number, BvcVerdict>,
): number | null {
  const n = bounds.length;
  const capacity = bounds.map(() => Array<number>(n).fill(0));
  for (const { a, b } of pairs) {
    capacity[a][b] = capacity[b][a] =
      Number(!seen.has(a * n + b)) + Number(!seen.has(b * n + a));
  }
  let best = Infinity;
  for (let w = 0; w < n; w++) {
    const rivals = bounds.map((_, i) => i).filter((i) => i !== w);
    const gap = (j: number) =>
      bounds[j].upper + Number(j < w) - bounds[w].lower;
    const incident = rivals.reduce((s, j) => s + capacity[w][j], 0);
    // We can always exchange a rival-only judgment for an unasked
    // win by w. This increases w's lower bound by as much as any rival
    // can regain in its upper bound. Try witnesses using only w's wins.
    const quotas = rivals.map((j) => Math.ceil(gap(j) / 2));
    let needed = Math.max(
      0,
      ...rivals.map((j, k) => quotas[k] - capacity[w][j]),
    );
    quotas.sort((a, b) => b - a);
    let prefix = 0;
    for (let k = 0; k < quotas.length; k++) {
      prefix += quotas[k];
      needed = Math.max(needed, Math.ceil(prefix / (k + 2)));
    }
    if (needed <= incident) {
      best = Math.min(best, needed);
      continue;
    }
    // Use every incident win. A rival-only match can reduce its two
    // upper bounds by two points total, including the split 1/1.
    const demand = bounds.map((_, j) =>
      j === w ? 0 : Math.max(0, gap(j) - 2 * (incident + capacity[w][j])),
    );
    const degree = demand.map((d) => Math.ceil(d / 2));
    if (
      rivals.some(
        (j) => degree[j] > rivals.reduce((s, i) => s + capacity[i][j], 0),
      )
    )
      continue;
    let extra = Math.ceil(demand.reduce((s, d) => s + d, 0) / 2);
    let available = 0;
    for (const { a, b } of pairs) {
      if (a === w || b === w) continue;
      available += capacity[a][b];
      extra = Math.max(extra, degree[a] + degree[b] - capacity[a][b]);
    }
    if (extra <= available) best = Math.min(best, incident + extra);
  }
  return Number.isFinite(best) ? best : null;
}

/**
 * Return the next single ordered comparison, or a decisive winner.
 * Supply a fixed candidate order and append at most one ballot per direction.
 * Failed attempts use "unknown": they stay in the bounds but are not retried.
 * If a direction is unavailable the cost table is an ordering heuristic.
 * Supplying a call budget also stops as soon as certification is impossible
 * even under the best conceivable future queries and answers. It does not
 * change query order. If neither winner nor next exists, abstain.
 */
export function decideBvcPairwise(
  size: number,
  ballots: readonly BvcBallot[],
  remainingCalls?: number,
): BvcPairwiseDecision {
  return decide(size, ballots, remainingCalls);
}

/**
 * Maximize the probability of certifying the exhaustive winner by the
 * specified call cap. Minimize expected calls among maximizers, then use
 * pair order. Optimality is conditional on the design prior and valid
 * responses. Fall back to the guarded unit schedule after a failed vote.
 */
export function decideBvcBudgetedPairwise(
  size: number,
  ballots: readonly BvcBallot[],
  remainingCalls: number,
): BvcPairwiseDecision {
  if (remainingCalls === undefined)
    throw new RangeError("A remaining call budget is required");
  return decide(size, ballots, remainingCalls, "coverage");
}

/**
 * Follow a compiled policy that weakly dominates the reference greedy order
 * in comparisons on each fixed table, including unavailable judgments.
 * Pass the actual ordered prefix returned by previous calls. Reordering it
 * or inserting votes from another schedule is an error. A binding budget
 * preserves every certificate greedy could reach by that cap, but early
 * abstentions can change which policy spends fewer calls.
 */
export function decideBvcGuardedPairwise(
  size: number,
  ballots: readonly BvcBallot[],
  remainingCalls?: number,
): BvcPairwiseDecision {
  return decide(size, ballots, remainingCalls, "guarded");
}

/** Pick the query tree for one known, fixed comparison budget.
 * Supply the ORIGINAL cap, excluding proposal calls, on every invocation.
 * This tree preserves any greedy certificate and never consumes more
 * logical comparison attempts on the same table at that cap. */
export function decideBvcKnownCapPairwise(
  size: number,
  cap: number,
  ballots: readonly BvcBallot[] = [],
): BvcPairwiseDecision {
  if (
    !Number.isInteger(cap) ||
    cap < 0 ||
    cap > size * (size - 1) ||
    !Array.isArray(ballots) ||
    ballots.length > cap
  )
    throw new RangeError("Invalid BVC comparison cap or prefix");
  return decide(size, ballots, cap - ballots.length, "known");
}

function decide(
  size: number,
  ballots: readonly BvcBallot[],
  remainingCalls?: number,
  strategy?: Pricing | "coverage" | "guarded" | "known",
): BvcPairwiseDecision {
  if (
    remainingCalls !== undefined &&
    (!Number.isSafeInteger(remainingCalls) || remainingCalls < 0)
  )
    throw new RangeError("Remaining BVC calls must be a nonnegative integer");
  if (!Number.isInteger(size) || size < 1 || size > 4)
    throw new RangeError("Pairwise BVC requires 1–4 candidates");
  if (!Array.isArray(ballots) || ballots.length > size * (size - 1))
    throw new RangeError("Invalid BVC ballot list");
  const seen = new Map<number, BvcVerdict>();
  let unavailable = 0;
  for (const { left, right, verdict } of ballots) {
    if (
      !Number.isInteger(left) ||
      !Number.isInteger(right) ||
      left < 0 ||
      left >= size ||
      right < 0 ||
      right >= size ||
      left === right
    )
      throw new RangeError("Invalid BVC candidate pair");
    const key = size * left + right;
    if (seen.has(key)) throw new Error("Duplicate BVC comparison");
    if (!["A", "B", "TIE", "unknown"].includes(verdict))
      throw new Error("Invalid BVC verdict");
    if (verdict === "unknown") unavailable++;
    seen.set(key, verdict);
  }
  const pricing = typeof strategy === "object" ? strategy : undefined;
  const pairs: Pair[] = [];
  let code = 0;
  for (let a = 0; a < size; a++) {
    for (let b = a + 1; b < size; b++) {
      const place = 9 ** pairs.length;
      pairs.push({ a, b, place, price: pricing?.weights[pairs.length] ?? 1 });
      let count = 0;
      let total = 0;
      const forward = seen.get(a * size + b);
      const reverse = seen.get(b * size + a);
      if (forward && forward !== "unknown") {
        total += forward === "A" ? 2 : forward === "TIE" ? 1 : 0;
        count++;
      }
      if (reverse && reverse !== "unknown") {
        total += reverse === "B" ? 2 : reverse === "TIE" ? 1 : 0;
        count++;
      }
      code += (count * count + total) * place;
    }
  }
  const lower = new Array<number>(size);
  const upper = new Array<number>(size);
  const remaining = readBounds(code, pairs, lower, upper);
  const winner = certifiedWinner(lower, upper);
  const decision: BvcPairwiseDecision = {
    bounds: lower.map((value, i) => ({ lower: value, upper: upper[i] })),
    fullComparisons: size * (size - 1),
    unavailable,
  };
  // Replay only after validating every ballot. Check the policy's terminal
  // marker against the ordinary certificate even for a shorter call cap.
  const known = strategy === "known";
  const guarded = strategy === "guarded" || known;
  const query = guarded
    ? guardQuery(
        size,
        ballots,
        known ? ballots.length + remainingCalls! : undefined,
      )
    : undefined;
  if (guarded || remainingCalls !== undefined) {
    decision.minimumAdditional =
      winner === undefined ? distance(decision.bounds, pairs, seen) : 0;
    const impossible = decision.minimumAdditional === null;
    const overBudget =
      remainingCalls !== undefined &&
      decision.minimumAdditional !== null &&
      decision.minimumAdditional > remainingCalls;
    if (
      guarded &&
      (query === undefined) !==
        (winner !== undefined || impossible || (known && overBudget))
    )
      throw new Error("Inconsistent guarded BVC stop");
    if (impossible || overBudget) return decision;
  }
  if (winner !== undefined) return { ...decision, winner };
  if (query) return { ...decision, next: query };
  if (seen.size === decision.fullComparisons) return decision;
  if (
    strategy === "coverage" &&
    !unavailable &&
    remainingCalls !== undefined &&
    remainingCalls < remaining
  ) {
    const shortfall = remaining - remainingCalls;
    const key = size * 16 + shortfall;
    let rule = policies.get(key);
    if (!rule) {
      rule = buildCoverage(size, pairs, shortfall);
      policies.set(key, rule);
    }
    // With a full-support design prior a feasible certificate must have
    // positive probability. The independent distance check has already run.
    if (!rule[code])
      throw new Error("Inconsistent BVC feasibility and coverage");
    const { a, b } = pairs[rule[code] - 1];
    decision.next = seen.has(a * size + b)
      ? { left: b, right: a }
      : { left: a, right: b };
    return decision;
  }
  let costs = pricing ? pricing.values : costsBySize.get(size);
  if (!costs) {
    costs = buildCosts(size, pairs);
    if (pricing) pricing.values = costs;
    else costsBySize.set(size, costs);
  }
  let best = Infinity;
  for (const pair of pairs) {
    const { a, b } = pair;
    const forward = !seen.has(a * size + b);
    if (!forward && seen.has(b * size + a)) continue;
    const cost = pair.price * 10 ** remaining + continuation(costs, code, pair);
    if (cost < best) {
      best = cost;
      decision.next = forward ? { left: a, right: b } : { left: b, right: a };
    }
  }
  return decision;
}
