import {
  createBvcPairwiseScheduler,
  decideBvcBudgetedPairwise,
  decideBvcGuardedPairwise,
  decideBvcKnownCapPairwise,
  decideBvcPairwise,
  groupBvcCandidates,
  parseBvcVerdict,
  scaleBvcPairwiseCosts,
  type BvcBallot,
  type BvcPairwiseObjective,
  type BvcPairwiseTrace,
} from "./pairwise.js";
import {
  CANDIDATE_PROMPT,
  COMPARISON_PROMPT,
  DEFAULT_ROLE_PROMPT,
  ROLE_PROMPTS,
  isValidPlanContent,
  normalizeBvcPlanHeadings,
} from "./prompts.js";
import type {
  BvcCallRecord,
  BvcEvent,
  BvcMessage,
  BvcRole,
  HistoryEntry,
} from "./types.js";

interface SelectionInput {
  task: string;
  context: string;
  roles: BvcRole[];
  judge: BvcRole;
  history: HistoryEntry[];
  signal?: AbortSignal;
  options: {
    mode: string;
    maxCalls: number;
    analysisMaxTokens: number;
    critiqueMaxTokens: number;
    pairwiseObjective: BvcPairwiseObjective;
    normalizeProposalHeadings: boolean;
  };
  callsUsed: () => number;
  callModel: (
    role: BvcRole,
    phase: "candidate" | "comparison",
    round: number,
    messages: BvcMessage[],
    maxOutputTokens: number,
  ) => AsyncGenerator<BvcEvent, { content: string; call: BvcCallRecord }>;
}

interface SelectionOutput {
  trace: BvcPairwiseTrace;
  reason: string;
  plan?: string;
}

/** Select a fixed proposal. A subsequent free-form rewrite would invalidate
 * the guarantee that the selected artifact matches the exhaustive council. */
export async function* selectBvcPlan(
  input: SelectionInput,
): AsyncGenerator<BvcEvent, SelectionOutput> {
  const { task, context, judge, roles, options, callModel, history, signal } =
    input;
  const trace: BvcPairwiseTrace = { candidates: [], excluded: [], ballots: [] };
  const cancel = () => {
    // A caller can cancel immediately after observing a ballot. The previous
    // decision still asks for that ballot and is no longer a valid summary.
    delete trace.decision;
    return { trace, reason: "cancelled; no plan saved" };
  };
  const proposals: HistoryEntry[] = [];
  const first = options.mode === "first-valid";
  const evidence = { task, repository_context: context };

  for (const role of roles) {
    if (signal?.aborted) return cancel();
    if (first && input.callsUsed() >= options.maxCalls) {
      return { trace, reason: "call limit reached before a valid proposal" };
    }
    const focus =
      role.systemPrompt ??
      (Object.hasOwn(ROLE_PROMPTS, role.name)
        ? ROLE_PROMPTS[role.name]
        : DEFAULT_ROLE_PROMPT.replace("{name}", () => role.name));
    const { call, content } = yield* callModel(
      role,
      "candidate",
      0,
      [
        { role: "system", content: focus + "\n" + CANDIDATE_PROMPT },
        { role: "user", content: JSON.stringify(evidence) },
      ],
      options.analysisMaxTokens,
    );
    const entry: HistoryEntry = {
      agent: role.name,
      content,
      phase: "candidate",
      round: 0,
    };
    history.push(entry);
    // Never use formatting to turn a partial or unconfirmed reply into a plan.
    // History stays byte-for-byte unchanged, including any code examples.
    const normalized =
      call.completionConfirmed && options.normalizeProposalHeadings
        ? normalizeBvcPlanHeadings(content)
        : undefined;
    const candidate = normalized ?? content;
    if (!call.completionConfirmed || !isValidPlanContent(candidate)) {
      trace.excluded.push({
        role: role.name,
        reason:
          call.status !== "complete"
            ? call.status
            : !call.completionConfirmed
              ? "unconfirmed"
              : "invalid structure",
      });
      continue;
    }
    if (normalized !== undefined)
      (trace.normalizedRoles ??= []).push(role.name);
    if (first) {
      if (signal?.aborted) return cancel();
      trace.candidates.push({ roles: [role.name] });
      return {
        plan: candidate,
        reason: "first confirmed, structurally valid proposal in role order",
        trace,
      };
    }
    proposals.push(
      normalized === undefined ? entry : { ...entry, content: candidate },
    );
  }
  if (signal?.aborted) return cancel();
  if (!proposals.length)
    return { trace, reason: "no confirmed, structurally valid candidate" };

  const groups = groupBvcCandidates(proposals);
  trace.candidates = groups.map((group) => ({
    roles: group.map((p) => p.agent),
  }));
  const comparison = (left: number, right: number): BvcMessage[] => [
    { role: "system", content: COMPARISON_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        ...evidence,
        A: groups[left][0].content,
        B: groups[right][0].content,
      }),
    },
  ];
  if (options.pairwiseObjective !== "calls")
    trace.objective = options.pairwiseObjective;
  if (options.pairwiseObjective === "prompt") {
    const lengths: number[] = [];
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        let length = 0;
        for (const { content } of comparison(i, j))
          for (const _ of content) length++;
        lengths.push(length);
      }
    }
    trace.pairCosts = scaleBvcPairwiseCosts(lengths);
  }
  // Choose the order once. Each step receives only this run's frozen votes.
  // A local input rejection still occupies a logical direction. Freeze the
  // cap here to avoid switching trees if such a ballot used no HTTP call.
  const cap = Math.min(
    groups.length * (groups.length - 1),
    options.maxCalls - input.callsUsed(),
  );
  if (options.pairwiseObjective === "known") trace.comparisonCap = cap;
  const decide = {
    calls: decideBvcPairwise,
    coverage: decideBvcBudgetedPairwise,
    guarded: decideBvcGuardedPairwise,
    known: (n: number, ballots: readonly BvcBallot[]) =>
      decideBvcKnownCapPairwise(n, cap, ballots),
    prompt: decideBvcPairwise,
  }[options.pairwiseObjective];
  const schedule = trace.pairCosts
    ? createBvcPairwiseScheduler(groups.length, trace.pairCosts)
    : (ballots: readonly BvcBallot[], remaining: number) =>
        decide(groups.length, ballots, remaining);
  for (;;) {
    if (signal?.aborted) return cancel();
    const remaining =
      trace.comparisonCap === undefined
        ? options.maxCalls - input.callsUsed()
        : trace.comparisonCap - trace.ballots.length;
    const decision = schedule(trace.ballots, remaining);
    trace.decision = decision;
    if (decision.winner !== undefined) {
      return {
        trace,
        reason:
          groups.length === 1
            ? "one distinct admissible plan"
            : "the remaining votes cannot change the selected plan",
        plan: groups[decision.winner][0].content,
      };
    }
    if (!decision.next) {
      return {
        trace,
        reason:
          decision.minimumAdditional === null
            ? "unavailable votes prevent a decisive result"
            : `call limit leaves ${remaining} comparisons, at least ${decision.minimumAdditional} needed`,
      };
    }
    const { left, right } = decision.next;
    // Freeze the judge input for this directed pair. No other candidates,
    // agent identities, running scores, or earlier ballots reach the judge.
    const round = trace.ballots.length;
    const { call, content } = yield* callModel(
      judge,
      "comparison",
      round,
      comparison(left, right),
      options.critiqueMaxTokens,
    );
    history.push({ agent: judge.name, content, phase: "comparison", round });
    const ballot: BvcBallot = {
      left,
      right,
      verdict: call.completionConfirmed ? parseBvcVerdict(content) : "unknown",
    };
    trace.ballots.push(ballot);
    yield { type: "ballot", ballot: { ...ballot } };
  }
}
