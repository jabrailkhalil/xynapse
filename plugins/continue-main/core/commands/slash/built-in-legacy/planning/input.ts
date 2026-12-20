import type { BvcPairwiseObjective } from "../../../../../packages/bvc/src/index.js";

export type Difficulty = "easy" | "medium" | "hard";

export interface CouncilGuiConfig {
  difficulty: Difficulty;
  task?: string;
  roles: Array<{
    name: string;
    modelTitle: string;
  }>;
  saveDiscussion?: boolean;
  bvcParams?: BVCParamsConfig;
}

// ── BVC Parameters (Algorithm 2 from thesis) ──────────────────────

/** BVC thresholds (defaults, can be overridden via GUI) */
const DEFAULT_TAU_VOTE = 0.3; // τ_vote: enter critique if D_vote > this
const DEFAULT_TAU_CRIT = 0.7; // τ_crit: early-fail if D_vote > this after critique
const DEFAULT_TAU_COV = 0.5; // τ_cov: structured-output degradation threshold
const DEFAULT_K_MAX = 2; // max critique rounds (adaptive, not fixed)
const DEFAULT_J_SO = 1; // bounded structured-output re-asks per invalid role
const DEFAULT_LAMBDA_COST = 0.1;
const DEFAULT_EPSILON_VOTE = 0.05;
const DEFAULT_EPSILON_COV = 0.03;

interface BVCParamsConfig {
  mode?:
    | "council"
    | "adaptive"
    | "single"
    | "fixed"
    | "pairwise"
    | "first-valid";
  pairwiseObjective?: BvcPairwiseObjective;
  normalizeProposalHeadings?: boolean;
  maxCalls?: number;
  tauVote?: number;
  tauCrit?: number;
  tauCov?: number;
  /** @deprecated Use tauCov. Kept for GUI compatibility. */
  tauCovBase?: number;
  kMax?: number;
  bRes?: number;
  pMax?: number;
  jSo?: number;
  lambdaCost?: number;
  epsilonVote?: number;
  epsilonCov?: number;
  selectiveActivation?: boolean;
  forceCouncil?: boolean;
  callTimeoutMs?: number;
}

export function resolveBVCParams(params?: BVCParamsConfig) {
  return {
    MODE: params?.forceCouncil
      ? ("council" as const)
      : (params?.mode ?? ("council" as const)),
    OBJECTIVE: params?.pairwiseObjective ?? ("calls" as const),
    MAX_CALLS: params?.maxCalls,
    NORMALIZE_HEADINGS: params?.normalizeProposalHeadings === true,
    TAU_VOTE: params?.tauVote ?? DEFAULT_TAU_VOTE,
    TAU_CRIT: params?.tauCrit ?? DEFAULT_TAU_CRIT,
    TAU_COV: params?.tauCov ?? params?.tauCovBase ?? DEFAULT_TAU_COV,
    K_MAX: params?.kMax ?? DEFAULT_K_MAX,
    B_RES: params?.bRes ?? 1,
    J_SO: params?.jSo ?? DEFAULT_J_SO,
    LAMBDA_COST: params?.lambdaCost ?? DEFAULT_LAMBDA_COST,
    EPSILON_VOTE: params?.epsilonVote ?? DEFAULT_EPSILON_VOTE,
    EPSILON_COV: params?.epsilonCov ?? DEFAULT_EPSILON_COV,
    CALL_TIMEOUT_MS: params?.callTimeoutMs ?? 120_000,
  };
}

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

/** Budget multiplier per difficulty (higher = more room for critique) */
export const DIFFICULTY_BUDGET: Record<Difficulty, number> = {
  easy: 1, // N+1 (no critique)
  medium: 2, // 2N+1
  hard: 3, // 3N+1
};

const VALID_DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

function validateDifficulty(value: unknown): Difficulty {
  if (
    typeof value === "string" &&
    VALID_DIFFICULTIES.includes(value as Difficulty)
  ) {
    return value as Difficulty;
  }
  return "medium";
}

function validateRoles(roles: unknown): CouncilGuiConfig["roles"] | undefined {
  if (!Array.isArray(roles) || roles.length === 0) return undefined;
  return roles.filter(
    (r) =>
      r &&
      typeof r.name === "string" &&
      r.name.trim() !== "" &&
      typeof r.modelTitle === "string",
  );
}

function isSelection(config: Partial<CouncilGuiConfig>) {
  return (
    config?.bvcParams?.mode === "pairwise" ||
    config?.bvcParams?.mode === "first-valid"
  );
}

// An explicit proposal configuration fixes the priority order. A missing
// or malformed entry must never silently select a different participant.
function configuredRoles(config: Partial<CouncilGuiConfig>) {
  const valid = validateRoles(config.roles);
  if (!isSelection(config) && config.roles === undefined) return undefined;
  if (
    !valid ||
    valid.length !== config.roles?.length ||
    valid.some((r) => !r.modelTitle.trim()) ||
    new Set(valid.map((r) => r.name.trim())).size !== valid.length
  )
    return [];
  return valid.map((r) => ({ ...r, name: r.name.trim() }));
}

function guiPayload(value: unknown): value is Partial<CouncilGuiConfig> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(value, key);
  return (
    isSelection(value as Partial<CouncilGuiConfig>) ||
    (has("roles") &&
      ["difficulty", "task", "saveDiscussion", "bvcParams"].some(has)) ||
    (has("task") && ["difficulty", "saveDiscussion", "bvcParams"].some(has))
  );
}

function parseGuiPayload(raw: string, suffix: string) {
  let config: unknown;
  try {
    config = JSON.parse(raw);
  } catch {
    return;
  }
  if (!guiPayload(config)) return;
  const params = config.bvcParams;
  const validOptions =
    (config.saveDiscussion === undefined ||
      typeof config.saveDiscussion === "boolean") &&
    (params === undefined ||
      (params !== null &&
        typeof params === "object" &&
        !Array.isArray(params)));
  return {
    difficulty: validateDifficulty(config.difficulty),
    task: suffix || (typeof config.task === "string" ? config.task.trim() : ""),
    // Both planning commands reject an empty explicit list before reading
    // context. A partial dialog payload cannot turn into a plain-text task.
    roleOverrides: validOptions ? configuredRoles(config) : [],
    saveDiscussion: config.saveDiscussion !== false,
    bvcParams: validOptions ? params : undefined,
  };
}

export function parseInput(input: string): {
  difficulty: Difficulty;
  task: string;
  roleOverrides?: CouncilGuiConfig["roles"];
  saveDiscussion: boolean;
  bvcParams?: BVCParamsConfig;
} {
  const trimmed = input.trim();

  // Dialog settings may precede the task, or contain the legacy task field.
  if (trimmed.startsWith("{")) {
    const newlineIdx = trimmed.indexOf("\n");
    if (newlineIdx >= 0) {
      const withSuffix = parseGuiPayload(
        trimmed.slice(0, newlineIdx),
        trimmed.slice(newlineIdx + 1).trim(),
      );
      if (withSuffix) return withSuffix;
    }
    const enclosed = parseGuiPayload(trimmed, "");
    if (enclosed) return enclosed;
  }

  // Text-based: /council [level] task
  const level = /^(easy|medium|hard)(?:\s+|$)/i.exec(trimmed);
  return {
    difficulty: validateDifficulty(level?.[1].toLowerCase()),
    task: level ? trimmed.slice(level[0].length) : trimmed,
    saveDiscussion: true,
  };
}

export function parseBvcInput(input: string): ReturnType<typeof parseInput> {
  const match = /^--(pairwise|first-valid)(?:\s|$)/i.exec(input.trim());
  if (!match) return parseInput(input);
  return {
    difficulty: "medium",
    task: input.trim().slice(match[0].length).trim(),
    saveDiscussion: true,
    bvcParams: {
      mode: match[1].toLowerCase() === "pairwise" ? "pairwise" : "first-valid",
    },
  };
}
