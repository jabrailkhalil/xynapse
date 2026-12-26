import type { SlashCommand } from "../../../../index.js";
import {
  runBvc,
  type BvcResult,
} from "../../../../../packages/bvc/src/index.js";
import {
  DIFFICULTY_BUDGET,
  DIFFICULTY_LABELS,
  parseBvcInput,
  resolveBVCParams,
} from "./input.js";
import {
  buildParticipants,
  getAvailableModels,
  findModelByTitle,
} from "./participants.js";
import { createBvcAdapter } from "./modelAdapter.js";
import { gatherPlanningContext } from "./context.js";
import {
  reportLabel,
  participants,
  formatBvcEvent,
  formatPortableBvcDiscussion,
} from "./report.js";
import { presentPlan } from "./save.js";

export const BvcCommand: SlashCommand = {
  name: "bvc",
  description:
    "BVC planning. Use --first-valid for one eligible draft or --pairwise to compare plans.",
  run: async function* ({
    ide,
    llm,
    input,
    config,
    contextItems = [],
    selectedCode = [],
    params: hostParams,
    abortController,
  }) {
    if (!input.trim()) {
      yield "Describe a task. Use `/bvc [easy|medium|hard] task`, `/bvc --first-valid task` or `/bvc --pairwise task`.";
      return;
    }
    if (abortController.signal.aborted) return;
    const { difficulty, task, roleOverrides, saveDiscussion, bvcParams } =
      parseBvcInput(input);
    if (!task.trim()) {
      yield "Describe a task. Example: `/bvc easy fix the failing parser test`.";
      return;
    }
    if (bvcParams?.mode === "pairwise" && roleOverrides?.length === 0) {
      yield "Pairwise planning requires a valid list of 2–4 distinct roles with configured models.";
      return;
    }
    if (roleOverrides?.length === 0) {
      yield "Choose distinct roles with configured models before planning.";
      return;
    }
    const models = getAvailableModels(config, llm);
    const missingModels = roleOverrides
      ?.filter((role) => !findModelByTitle(models, role.modelTitle))
      .map((role) => role.modelTitle);
    if (missingModels?.length) {
      yield `BVC configuration references unavailable models: ${[
        ...new Set(missingModels.map(reportLabel)),
      ].join(", ")}.`;
      return;
    }
    const agents = buildParticipants(models, "bvc", roleOverrides);
    if (!agents.length) {
      yield "No available models. Add a chat model in config.yaml.";
      return;
    }
    const params = resolveBVCParams(bvcParams);
    const previewOnly = hostParams?.bvcPreviewOnly === true;
    const isPairwise = params.MODE === "pairwise";
    const isFirst = params.MODE === "first-valid";
    if (isPairwise && (agents.length < 2 || agents.length > 4)) {
      yield "Pairwise planning requires 2–4 roles.";
      return;
    }
    const maximum = isPairwise ? agents.length ** 2 : agents.length;
    const callLimit =
      isPairwise || isFirst
        ? (params.MAX_CALLS ?? maximum)
        : agents.length * DIFFICULTY_BUDGET[difficulty] + params.B_RES;
    if (
      (isPairwise || isFirst) &&
      (!Number.isSafeInteger(callLimit) ||
        callLimit < (isPairwise ? agents.length : 1) ||
        callLimit > maximum)
    ) {
      yield `Choose a call limit from ${isPairwise ? agents.length : 1} to ${maximum}.`;
      return;
    }
    const { adapter, roles } = createBvcAdapter(agents);
    yield isPairwise
      ? "## BVC | Pairwise selection\n\n"
      : isFirst
        ? "## BVC | First eligible plan\n\n"
        : `## BVC portable v1 | ${DIFFICULTY_LABELS[difficulty]}\n\n`;
    yield "Gathering attached context and repository overview...\n\n";
    const context = await gatherPlanningContext(
      ide,
      contextItems,
      selectedCode,
      abortController.signal,
    );
    if (abortController.signal.aborted) return;
    yield `**Task:** ${reportLabel(task)}\n`;
    yield `**Participants:** ${participants(agents)}\n`;
    yield `**Budget:** ${callLimit} provider calls\n`;
    yield `**Mode:** ${params.MODE}\n`;
    if (isPairwise) {
      yield "The first model compares frozen plans in both orders. Selection stops when the remaining votes cannot change the winner.\n";
      yield `**Schedule:** ${params.OBJECTIVE}\n`;
    }
    if (isFirst)
      yield "The first confirmed plan that passes the format check is returned without comparison.\n";
    yield `**Context:** ${context.content.length.toLocaleString()} characters${context.truncated ? " (truncated by host)" : ""}\n`;
    yield "**Guarantee:** planning only; agreement is not test verification\n";

    let result: BvcResult | undefined;
    try {
      for await (const event of runBvc({
        task,
        context: context.content,
        roles,
        adapter,
        synthesisModelId: roles[0].modelId,
        signal: abortController.signal,
        options: {
          requireConfirmedSynthesis: true,
          ...((isPairwise || isFirst) && params.NORMALIZE_HEADINGS
            ? { normalizeProposalHeadings: true }
            : {}),
          mode: params.MODE,
          maxCalls: callLimit,
          callTimeoutMs: params.CALL_TIMEOUT_MS,
          ...(isPairwise
            ? { pairwiseObjective: params.OBJECTIVE }
            : isFirst
              ? {}
              : {
                  maxCritiqueRounds: params.K_MAX,
                  maxRecoveryAttempts: params.J_SO,
                  tauVote: params.TAU_VOTE,
                  tauCrit: params.TAU_CRIT,
                  tauCov: params.TAU_COV,
                  lambdaCost: params.LAMBDA_COST,
                  epsilonVote: params.EPSILON_VOTE,
                  epsilonCov: params.EPSILON_COV,
                }),
        },
      })) {
        if (event.type === "complete") result = event.result;
        const output = formatBvcEvent(event);
        if (output) yield output;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      yield `\n\n**BVC failed before producing a saveable plan:** ${message}\n`;
      return;
    }

    const normalized =
      result?.firstValid?.normalizedRoles ?? result?.pairwise?.normalizedRoles;
    if (normalized?.length)
      yield `**Shifted headings corrected** for ${normalized.map(reportLabel).join(", ")}. Saved discussions include the original replies.\n`;
    if (result?.firstValid) {
      for (const item of result.firstValid.excluded)
        yield `\n**Excluded ${reportLabel(item.role)}** (${item.reason})\n`;
      if (result.firstValid.selectedRole)
        yield `**First eligible plan** from ${reportLabel(result.firstValid.selectedRole)}. No judge was used.\n`;
    }
    if (result?.pairwise) {
      const { decision, candidates, excluded, comparisonCap } = result.pairwise;
      if (comparisonCap !== undefined)
        yield `**Comparison slots used** ${result.pairwise.ballots.length}/${comparisonCap}. Unavailable answers consume a slot.\n`;
      for (const item of excluded)
        yield `\n**Excluded ${reportLabel(item.role)}** (${item.reason})\n`;
      if (decision) {
        const attempted = result.calls.filter(
          (c) => c.phase === "comparison" && c.attempted,
        ).length;
        yield `\n**Comparison requests** ${attempted}/${decision.fullComparisons}. Unavailable votes ${decision.unavailable}.\n`;
        if (decision.winner !== undefined) {
          yield `**Selected P${decision.winner + 1}** from ${candidates[decision.winner].roles.map(reportLabel).join(", ")}. ${result.reason}.\n`;
        }
      }
    }
    if (!result || result.status !== "planned" || !result.plan) {
      yield `\n\n**No plan saved:** ${result?.reason ?? "the run did not complete"}.\n`;
      return;
    }

    const confirmedCalls = result.calls.filter(
      (call) => call.completionConfirmed,
    ).length;
    yield `\n\n---\n\n**Run:** ${result.callsUsed}/${result.callLimit} calls; ${result.critiqueRounds} critique rounds; ${result.distinctModels} model configurations\n`;
    yield `**Provider metadata:** ${confirmedCalls}/${result.callsUsed} completions explicitly confirmed; usage ${result.usageComplete ? "complete" : "partial"}\n`;
    if (abortController.signal.aborted) return;
    const completed = result;
    yield* presentPlan({
      ide,
      kind: "bvc",
      previewOnly,
      plan: result.plan,
      discussion: saveDiscussion
        ? () => formatPortableBvcDiscussion(completed, task, agents, difficulty)
        : undefined,
      signal: abortController.signal,
    });
  },
};
