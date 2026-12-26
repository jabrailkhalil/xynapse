import type { BvcScoreBound } from "../../../../packages/bvc/src/pairwise";
import type { Vote } from "./planning";

interface RecordedVote {
  left: number;
  right: number;
  verdict: string;
  tokens: number;
}
export interface Run {
  used: number;
  winner: number | null;
  votes: RecordedVote[];
}
export function countRu(value: number, forms: [string, string, string]) {
  const m = value % 100;
  const index =
    m > 10 && m < 20
      ? 2
      : value % 10 === 1
      ? 0
      : value % 10 === 2 || value % 10 === 3 || value % 10 === 4
      ? 1
      : 2;
  return new Intl.NumberFormat("ru-RU").format(value) + " " + forms[index];
}
export const requests = (n: number) =>
  countRu(n, ["запрос", "запроса", "запросов"]);
export const comparisons = (n: number) =>
  countRu(n, ["сравнение", "сравнения", "сравнений"]);
export const numberRu = (n: number) => new Intl.NumberFormat("ru-RU").format(n);
export const rate = (saved: number, full: number) =>
  full === 0
    ? "0"
    : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(
        (100 * saved) / full,
      );
export const optionLabel = (index: number) => String.fromCharCode(65 + index);

export function savings(vote: Vote) {
  const { decision, ballots } = vote;
  if (decision.winner === undefined) return null;
  const full = decision.fullComparisons;
  return { full, used: ballots.length, saved: full - ballots.length };
}

// Each remaining directed ballot can award a competitor at most two points.
// The order used to break equal final scores is the initial option order.
export function prefixBounds(
  n: number,
  votes: RecordedVote[],
): BvcScoreBound[] {
  const bounds = Array.from({ length: n }, () => ({
    lower: 0,
    upper: 4 * (n - 1),
  }));
  for (const { left, right, verdict } of votes) {
    if (verdict === "unknown") continue;
    const score = verdict === "TIE" ? 1 : verdict === "A" ? 2 : 0;
    bounds[left].lower += score;
    bounds[left].upper -= 2 - score;
    bounds[right].lower += 2 - score;
    bounds[right].upper -= score;
  }
  return bounds;
}
export function priorityMatters(bounds: BvcScoreBound[], winner: number) {
  return bounds.some(
    (item, i) => i !== winner && item.upper === bounds[winner].lower,
  );
}
export function aggregate(cases: Run[]) {
  let full = 0,
    used = 0,
    allTokens = 0,
    usedTokens = 0,
    matched = 0,
    ties = 0;
  for (const run of cases) {
    const n = (1 + Math.sqrt(1 + 4 * run.votes.length)) / 2;
    const scores = prefixBounds(n, run.votes);
    if (
      run.winner !== null &&
      scores.every(
        (s, i) =>
          i === run.winner ||
          s.upper < scores[run.winner!].lower ||
          (i > run.winner! && s.upper === scores[run.winner!].lower),
      )
    ) {
      matched++;
      if (priorityMatters(scores, run.winner)) ties++;
    }
    full += run.votes.length;
    used += run.used;
    run.votes.forEach(({ tokens }, i) => {
      allTokens += tokens;
      if (i < run.used) usedTokens += tokens;
    });
  }
  return {
    full,
    used,
    saved: full - used,
    allTokens,
    usedTokens,
    savedTokens: allTokens - usedTokens,
    matched,
    total: cases.length,
    ties,
  };
}
