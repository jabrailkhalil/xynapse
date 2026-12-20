import type {
  BvcEvent,
  BvcResult,
} from "../../../../../packages/bvc/src/index.js";
import { DIFFICULTY_LABELS, type Difficulty } from "./input.js";
import type { CouncilAgent } from "./participants.js";
function formatMetric(value: number | undefined): string {
  return value === undefined ? "undef" : value.toFixed(2);
}

export function reportLabel(value: string) {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\\`*_{}[\]()<>#|~]/g, (c) => "\\" + c);
}

export function reportBlock(raw: string) {
  const width = (raw.match(/~+/g) ?? []).reduce(
    (n, run) => Math.max(n, run.length + 1),
    3,
  );
  const marker = "~".repeat(width);
  return `${marker}text\n${raw}\n${marker}\n`;
}

export function participants(agents: CouncilAgent[]) {
  return agents
    .map(
      (agent) =>
        `${reportLabel(agent.name)} (${reportLabel(agent.llm.title || agent.llm.model)})`,
    )
    .join(", ");
}

export function formatPortableBvcDiscussion(
  result: BvcResult,
  task: string,
  agents: CouncilAgent[],
  difficulty: Difficulty,
): string {
  const lines = [
    "# BVC Discussion\n",
    `**Task:** ${reportLabel(task)}\n`,
    `**Level:** ${result.pairwise ? "Pairwise" : result.firstValid ? "First eligible plan" : DIFFICULTY_LABELS[difficulty]}\n`,
    `**Policy:** ${result.policyVersion}\n`,
    `**Route:** ${result.route} — ${result.reason}\n`,
    `**Participants:** ${participants(agents)}\n`,
    `**Budget:** ${result.callsUsed}/${result.callLimit} provider calls\n`,
    `**Critique rounds:** ${result.critiqueRounds}\n`,
    `**Verification:** ${result.verification}\n`,
    `**Reported usage:** ${result.reportedUsage.inputTokens} input, ${result.reportedUsage.outputTokens} output tokens (${result.usageComplete ? "complete" : "partial"})\n`,
  ];
  if (result.disagreement) {
    lines.push(
      `**Disagreement:** D_vote=${formatMetric(result.disagreement.D_vote)}, D_cov=${result.disagreement.D_cov.toFixed(2)}, comparable axes=${result.disagreement.T_ge2.length}\n`,
    );
  }
  const normalized =
    result.firstValid?.normalizedRoles ?? result.pairwise?.normalizedRoles;
  if (normalized?.length)
    lines.push(
      `**Shifted headings corrected** for ${normalized.map(reportLabel).join(", ")}. Original responses appear below.\n`,
    );
  if (result.firstValid) {
    lines.push("\n## First eligible proposal\n");
    for (const item of result.firstValid.excluded)
      lines.push(`- Excluded ${reportLabel(item.role)} (${item.reason})\n`);
    if (result.firstValid.selectedRole)
      lines.push(
        `- Selected ${reportLabel(result.firstValid.selectedRole)} after a format check. No judge was used.\n`,
      );
  }
  if (result.pairwise) {
    const { candidates, excluded, ballots, decision } = result.pairwise;
    lines.push("\n## Pairwise selection\n");
    lines.push(`Schedule: ${result.pairwise.objective ?? "calls"}.\n`);
    if (result.pairwise.comparisonCap !== undefined)
      lines.push(
        `Comparison slots used: ${ballots.length}/${result.pairwise.comparisonCap}. This includes unavailable answers.\n`,
      );
    if (result.pairwise.pairCosts)
      lines.push(
        `Relative prompt prices in pair order: ${result.pairwise.pairCosts.join(", ")}.\n`,
      );
    lines.push(
      "Scores use two points for a win and one per side for a tie. Missing votes remain open. Equal scores prefer the earlier candidate.\n",
    );
    for (const [i, candidate] of candidates.entries()) {
      const bounds = decision?.bounds[i];
      lines.push(
        `- P${i + 1} (${candidate.roles.map(reportLabel).join(", ")}), score ${bounds?.lower}–${bounds?.upper}${i === decision?.winner ? " **selected**" : ""}\n`,
      );
    }
    for (const failure of excluded)
      lines.push(
        `- Excluded ${reportLabel(failure.role)} (${failure.reason})\n`,
      );
    for (const [i, ballot] of ballots.entries())
      lines.push(
        `- Vote ${i + 1}. A = P${ballot.left + 1}, B = P${ballot.right + 1}. Verdict ${ballot.verdict}\n`,
      );
    lines.push(
      "\nThe bounds certify the choice under the remaining votes only. Code verification is separate.\n",
    );
  }
  lines.push("\n## Call trace\n");
  lines.push(
    "| # | Role | Model | Phase | Status | Finish | Time | Omitted evidence chars |\n",
  );
  lines.push("|---:|---|---|---|---|---|---:|---:|\n");
  for (const call of result.calls) {
    const model = reportLabel(call.modelId);
    lines.push(
      `| ${call.index} | ${reportLabel(call.role)} | ${model} | ${call.phase} | ${call.status} | ${call.finishReason ?? "unknown"} | ${call.elapsedMs} ms | ${call.omittedEvidenceChars} |\n`,
    );
  }
  for (const phase of [
    "analysis",
    "recovery",
    "critique",
    "candidate",
  ] as const) {
    const entries = result.history.filter((entry) => entry.phase === phase);
    if (!entries.length) continue;
    lines.push(`\n## ${phase[0].toUpperCase()}${phase.slice(1)}\n`);
    for (const entry of entries) {
      lines.push(
        `\n### ${reportLabel(entry.agent)} — round ${entry.round + 1}\n\n${reportBlock(entry.content)}\n`,
      );
    }
  }
  return lines.join("");
}

export function formatBvcEvent(event: BvcEvent): string | undefined {
  switch (event.type) {
    case "route":
      return `\n**Route:** ${event.route} — ${event.reason}\n\n`;
    case "call": {
      if (event.phase === "candidate")
        return `\n**Requesting a plan from ${reportLabel(event.role)}**\n`;
      if (event.phase === "comparison")
        return `\n**Comparison ${event.round + 1}** `;
      const phase =
        event.phase === "analysis"
          ? "Independent analysis"
          : event.phase === "critique"
            ? `Critique round ${event.round + 1}`
            : event.phase === "recovery"
              ? "Structured-output recovery"
              : "Plan synthesis";
      return `\n### ${phase}: ${reportLabel(event.role)}\n\n`;
    }
    case "text":
      return event.phase === "comparison" || event.phase === "candidate"
        ? undefined
        : event.text;
    case "ballot":
      return `A = P${event.ballot.left + 1}, B = P${event.ballot.right + 1}. Verdict ${event.ballot.verdict}\n`;
    case "call_end":
      return event.call.status === "complete"
        ? event.call.phase === "comparison"
          ? undefined
          : event.call.omittedEvidenceChars > 0
            ? `\n**Context limit:** peer reports were shortened by ${event.call.omittedEvidenceChars} characters; full reports are retained in the discussion.\n`
            : "\n"
        : `\n\n**Call ${event.call.index} ended with ${event.call.status}; its partial output was excluded.**\n`;
    case "metrics":
      return `\n**Decision diagnostics (round ${event.round}):** D_vote=${formatMetric(event.disagreement.D_vote)}, D_cov=${event.disagreement.D_cov.toFixed(2)}, comparable axes=${event.disagreement.T_ge2.length}\n`;
    case "critique_decision":
      return event.allowed
        ? `\n**Critique:** ${event.reason}\n`
        : `\n**Critique stopped:** ${event.reason}\n`;
    case "complete":
      return undefined;
  }
}
