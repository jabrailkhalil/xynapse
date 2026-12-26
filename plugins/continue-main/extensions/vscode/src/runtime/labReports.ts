import * as path from "node:path";

function timestampForArtifactName(now: Date) {
  return now
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .replace("Z", "");
}

function slugForArtifactName(value: string, fallback: string) {
  const asciiValue = value.normalize("NFKD").replace(/[^\x00-\x7F]/g, "");
  const slug = asciiValue
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const fallbackSlug = fallback
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || fallbackSlug || "lab-run";
}

function extractLabTaskTitle(prompt: string) {
  const jsonStart = prompt.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(prompt.slice(jsonStart));
      if (typeof parsed?.task === "string" && parsed.task.trim()) {
        return parsed.task.trim();
      }
    } catch {
      // The prompt may contain prose before/after JSON. Fall back to text rules.
    }
  }

  const taskLine = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^task\s*[:=]/i.test(line) || /^задача\s*[:=]/i.test(line));
  if (taskLine) {
    return taskLine.replace(/^[^:=]+[:=]\s*/, "").trim();
  }

  return (
    prompt
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim() ?? "lab-run"
  );
}

export function relativizeWorkspacePath(cwd: string, absPath: string) {
  return path.relative(cwd, absPath).replace(/\\/g, "/");
}

function buildCorePlanPrompt(planRelPath: string, hasLabCoreHandoff = false) {
  return [
    `Read the Core improvement plan at \`${planRelPath}\` and implement only the concrete items listed there.`,
    ...(hasLabCoreHandoff
      ? [
          "If the plan contains a `Lab Core Handoff` section, use that as the primary task after inspecting the workspace.",
        ]
      : []),
    "Inspect the current workspace files first, then apply the smallest useful code/UI changes.",
    "Do not paste the Lab report into the answer, do not echo full files, and do not rewrite working code from scratch unless the plan explicitly requires it.",
    "After editing, briefly list changed files and the checks you ran.",
  ].join("\n");
}

function buildCoreRefinementPrompt(planRelPath: string) {
  return [
    `Read the rejected Lab verification plan at \`${planRelPath}\`.`,
    "Do not edit project source files yet.",
    "Convert the Lab findings into a concise implementation brief: a clarified goal, 2-3 concrete feature scopes, acceptance criteria, risks, and the exact next prompt to run once a scope is chosen.",
    "Keep the answer short and actionable. Do not paste the Lab report, raw logs, prompt files, or full source files.",
  ].join("\n");
}

function asciiSummary(value: string, fallback: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.replace(/\s+/g, " ");
}

function limitText(value: string, maxChars: number) {
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxChars)}\n\n[truncated: ${
    trimmed.length - maxChars
  } chars omitted]`;
}

function compactLabOutputForArtifact(output: string, maxChars: number) {
  const htmlOmitted =
    "[omitted HTML document dump; inspect the workspace file directly]";
  const cleaned = output
    .replace(/<!doctype html[\s\S]*?<\/html>/gi, htmlOmitted)
    .replace(
      /\u2026 output truncated for display; full result preserved in session\./g,
      "[tool output truncated]",
    )
    .replace(
      /\.{3} output truncated for display; full result preserved in session\./g,
      "[tool output truncated]",
    )
    .replace(/\n{3,}/g, "\n\n");
  return limitText(cleaned, maxChars);
}

function compactLabOutputForPlan(output: string) {
  const compact = compactLabOutputForArtifact(output, 12000);
  const finalMarkers = [
    "---BVC Verification Report",
    "BVC Verification Report",
    "BVC Verification",
    "Final Verdict",
    "Verdict",
    "Now I have the full workspace context",
  ];
  const markerIndexes = finalMarkers
    .map((marker) => {
      const index = compact.toLowerCase().indexOf(marker.toLowerCase());
      return index >= 0 ? index : undefined;
    })
    .filter((index): index is number => index !== undefined);
  const finalAnswer =
    markerIndexes.length > 0
      ? compact.slice(Math.min(...markerIndexes))
      : compact;

  const lines = finalAnswer
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return false;
      }
      if (
        /^(read_file|file_search|text_search|write_file|edit_file|bash)\b/i.test(
          trimmed,
        )
      ) {
        return false;
      }
      if (
        /^(xynapse activity:|runtime route:|runtime env:|runtime state:)/i.test(
          trimmed,
        )
      ) {
        return false;
      }
      if (
        /^(workspace root:|user task:|end of xynapse internal prompt)/i.test(
          trimmed,
        )
      ) {
        return false;
      }
      if (/^(in \.|[{}"\[\]],?)/i.test(trimmed)) {
        return false;
      }
      if (
        /[\\/]?\.xynapse[\\/]|xynapse-lab\.jsonl|lab-ui-\d+|last-run\.json/i.test(
          trimmed,
        )
      ) {
        return false;
      }
      if (/^(<!doctype|<html|<head|<body|<style|<script|<\/)/i.test(trimmed)) {
        return false;
      }
      if (/^[.#]?[a-z0-9_-]+\s*\{/i.test(trimmed)) {
        return false;
      }
      return true;
    });
  return limitText(lines.join("\n"), 6000);
}

function extractLabCoreHandoff(output: string) {
  const patterns = [
    /(?:^|\n)\s*#{1,3}\s*Core prompt\s*\n([\s\S]*?)(?=\n\s*#{1,3}\s+\S|\n\s*Saved readable Lab report:|\n\s*Process exited|\s*$)/i,
    /(?:^|\n)\s*Core Prompt\s*(?:\n|:)\s*([\s\S]*?)(?=\n\s*(?:Acceptance Criteria|Conflicts|Final Plan|Saved readable Lab report:|Process exited)|\s*$)/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(output);
    if (!match?.[1]) {
      continue;
    }
    const cleaned = match[1]
      .replace(/^\s*code[ \t]*\r?\n/i, "")
      .replace(/^```(?:text)?\s*/i, "")
      .replace(/```$/i, "")
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter(
        (line) =>
          !/^(Saved readable Lab report:|Saved Core|Paste this into Xynapse Core:|Process exited)/i.test(
            line.trim(),
          ),
      )
      .join("\n")
      .trim();
    if (cleaned.length >= 24) {
      return limitText(cleaned, 1800);
    }
  }

  return "";
}

function detectGenericBvcRubric(output: string) {
  const lower = output.toLowerCase();
  const rubricSignals = [
    /identify the task and roles/i,
    /verification criteria/i,
    /check for the presence/i,
    /verify the implementation/i,
    /ensure css is used/i,
    /high confidence if/i,
    /medium confidence if/i,
    /low confidence if/i,
    /pass if .*meets all criteria/i,
    /fail if .*significant issues/i,
  ];

  const signalCount = rubricSignals.filter((signal) =>
    signal.test(output),
  ).length;
  const hasBvcShape =
    /\bbvc verification\b/i.test(output) ||
    (lower.includes("criteria") &&
      lower.includes("checks") &&
      lower.includes("contradictions") &&
      lower.includes("confidence") &&
      lower.includes("final verdict"));

  return hasBvcShape && signalCount >= 4;
}

function detectCouncilConfigEcho(output: string) {
  const echoSignals = [
    /the task is to/i,
    /should be reviewed by a council/i,
    /difficulty level is set/i,
    /since the task is in plan mode/i,
    /i will proceed to summarize/i,
    /task:\s*.+roles:/is,
    /the council review will provide/i,
    /will provide opinions/i,
  ];
  const signalCount = echoSignals.filter((signal) =>
    signal.test(output),
  ).length;
  const hasCouncilDeliverable =
    /(^|\n)\s*#{1,3}\s*(Role opinions|Conflicts|Synthesis|Final decision|Final plan|Implementation plan|Acceptance criteria|Core prompt|План|Критерии|Итоговое решение)/im.test(
      output,
    ) || /(^|\n)\s*[-*]\s*(PM|Architect|Developer|Reviewer)\s*:/im.test(output);

  return signalCount >= 2 && !hasCouncilDeliverable;
}

function detectLabRejected(output: string) {
  return (
    /\bREJECTED\b|insufficient specification|not a verifiable requirement|cannot proceed as defined/i.test(
      output,
    ) ||
    detectGenericBvcRubric(output) ||
    detectCouncilConfigEcho(output)
  );
}

function buildRejectedFindingsSummary(output: string) {
  const reasons = new Set<string>();
  if (
    /vague|ambig|undefined|not a verifiable requirement|more powerful/i.test(
      output,
    )
  ) {
    reasons.add(
      "The Lab run rejected the request because the task is too vague to implement safely.",
    );
  }
  if (
    /acceptance criteria|success metrics|testable|verifiability/i.test(output)
  ) {
    reasons.add(
      "Acceptance criteria and measurable success conditions are missing.",
    );
  }
  if (/same model|identical model|role diversity|uniform model/i.test(output)) {
    reasons.add(
      "The BVC role setup has weak diversity because multiple roles use the same model.",
    );
  }
  if (/no existing user stories|traceability|baseline spec/i.test(output)) {
    reasons.add(
      "There is no baseline specification or user story to trace the requested improvement against.",
    );
  }
  if (detectGenericBvcRubric(output)) {
    reasons.add(
      "BVC returned a generic verification rubric instead of concrete implementation findings.",
    );
    reasons.add(
      "BVC is for checking an existing candidate answer or claim; use Council or Compare when the user needs a plan generated from scratch.",
    );
  }
  if (detectCouncilConfigEcho(output)) {
    reasons.add(
      "Council returned a configuration summary instead of role opinions, tradeoffs, final plan, and acceptance criteria.",
    );
    reasons.add(
      "Run Council again with the updated prompt; it must produce the requested deliverable immediately, not describe what it will do.",
    );
  }

  if (reasons.size === 0) {
    reasons.add(
      "The Lab result did not contain concrete, implementable findings.",
    );
  }

  const examples: string[] = [];
  for (const match of output.matchAll(/"([^"]{12,160})"/g)) {
    const value = match[1].trim();
    if (
      /add|support|calculator|operation|history|theme|unit|matrix|graph|solver/i.test(
        value,
      ) &&
      !examples.includes(value)
    ) {
      examples.push(value);
    }
    if (examples.length >= 3) {
      break;
    }
  }

  const lines = [
    "Lab verdict: REJECTED - insufficient specification.",
    "",
    "High-signal findings:",
    ...Array.from(reasons).map((reason) => `- ${reason}`),
    "",
    "Core should not implement code from this plan yet. It should first produce a concrete implementation brief.",
  ];

  if (examples.length > 0) {
    lines.push("", "Possible concrete scopes mentioned by Lab:");
    lines.push(...examples.map((example) => `- ${example}`));
  }

  return lines.join("\n");
}

function fencedText(value: string) {
  // A pasted code sample may itself contain a Markdown fence.
  let length = 3;
  for (const match of value.matchAll(/`+/g)) {
    length = Math.max(length, match[0].length + 1);
  }
  const fence = "`".repeat(length);
  return [fence + "text", value, fence];
}

function metadataText(text: string) {
  return text.replace(/[\r\n]+/g, " ");
}

export type LabArtifactInput = {
  cwd: string;
  runId: string;
  title: string;
  model?: string;
  route?: string;
  prompt: string;
  output: string;
  exitCode?: number | null;
  incomplete?: boolean;
};

export function renderLabArtifacts(options: LabArtifactInput, now: Date) {
  const taskTitle = extractLabTaskTitle(options.prompt);
  const artifactBase = `${timestampForArtifactName(now)}-${slugForArtifactName(
    taskTitle,
    options.runId,
  )}`;
  const labDir = path.join(options.cwd, ".xynapse", "lab");
  const reportsDir = path.join(labDir, "reports");
  const plansDir = path.join(labDir, "core-plans");

  const reportPath = path.join(reportsDir, `${artifactBase}.md`);
  const planPath = path.join(plansDir, `${artifactBase}-core-plan.md`);
  const reportRelPath = relativizeWorkspacePath(options.cwd, reportPath);
  const planRelPath = relativizeWorkspacePath(options.cwd, planPath);
  const taskSummary = asciiSummary(
    taskTitle,
    "See the source Lab report for the original user task.",
  );
  const compactReportOutput = compactLabOutputForArtifact(
    options.output,
    30000,
  );
  const rejected = detectLabRejected(options.output);
  const labCoreHandoff = rejected ? "" : extractLabCoreHandoff(options.output);
  const corePrompt = rejected
    ? buildCoreRefinementPrompt(planRelPath)
    : buildCorePlanPrompt(planRelPath, !!labCoreHandoff);
  const planFindings = rejected
    ? buildRejectedFindingsSummary(options.output)
    : compactLabOutputForPlan(options.output);

  const reportLines = [
    `# ${metadataText(options.title)}`,
    "",
    `- Workspace: \`${metadataText(options.cwd)}\``,
    `- Task: ${metadataText(taskTitle)}`,
    `- Model: ${metadataText(options.model ?? "unknown")}`,
    `- Exit code: ${options.exitCode ?? "unknown"}`,
    ...(options.incomplete ? ["- Result: Incomplete response"] : []),
    ...(options.route ? [`- Route: \`${metadataText(options.route)}\``] : []),
    `- Created: ${now.toISOString()}`,
    "",
    "## User Request",
    "",
    ...fencedText(options.prompt.trim()),
    "",
    "## Lab Output",
    "",
    compactReportOutput || "_No output captured._",
    "",
  ];
  const report = reportLines.join("\n");

  const plan = [
    rejected ? "# Core Refinement Plan" : "# Core Improvement Plan",
    "",
    `Source Lab report: \`${reportRelPath}\``,
    `Task: ${taskSummary}`,
    `Lab verdict: ${
      rejected
        ? "REJECTED - specification refinement required"
        : "Implementation candidate"
    }`,
    "",
    "## Prompt For Xynapse Core",
    "",
    ...fencedText(corePrompt),
    "",
    rejected ? "## Refinement Plan" : "## Implementation Plan",
    "",
    ...(rejected
      ? [
          "1. Do not edit project source files from this rejected BVC result.",
          "2. Turn the vague request into a concrete implementation brief.",
          "3. Propose 2-3 scoped options and acceptance criteria for each option.",
          "4. Recommend one next prompt that can be sent back to Lab/Core after the user chooses a scope.",
          "5. Keep the answer concise and avoid raw Lab logs or tool output.",
        ]
      : [
          "1. Read this plan first. Open the source Lab report only if a finding is unclear.",
          "2. Inspect the current workspace files mentioned by the findings before editing.",
          "3. Apply the smallest set of code/UI changes that addresses the high-signal findings.",
          "4. Preserve the user's existing project structure and do not replace working code without a reason.",
          "5. Do not echo the Lab report, prompt file, full source files, or raw tool output in the final answer.",
          "6. Verify the changed behavior with the available file/runtime tools and report what was checked.",
        ]),
    "",
    ...(labCoreHandoff
      ? ["## Lab Core Handoff", "", ...fencedText(labCoreHandoff), ""]
      : []),
    "## Findings Summary",
    "",
    ...fencedText(
      planFindings ||
        "No concise Lab findings captured. Open the source Lab report if needed.",
    ),
    "",
  ].join("\n");

  return {
    reportPath,
    planPath,
    report,
    plan,
    reportRelPath,
    planRelPath,
    corePrompt,
    rejected,
  };
}

function stripInlineMarkdownCode(text: string) {
  const trimmed = text.trim();
  if (trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.length > 1) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseLabReportMetadata(raw: string) {
  const metadata: Record<string, string> = Object.create(null);
  for (const line of raw.split(/\r?\n/)) {
    // The prompt and Lab output may repeat or quote the metadata list.
    if (/^\s*##\s/.test(line)) break;
    const match = /^-\s+([^:]+):\s*(.*)$/.exec(line);
    if (match) {
      metadata[match[1].trim().toLowerCase()] = stripInlineMarkdownCode(
        match[2],
      );
    }
  }
  return metadata;
}

function extractMarkdownSection(raw: string, heading: string) {
  const section: string[] = [];
  let active = false;
  let fence: string | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    const marker = /^(`{3,}|~{3,})/.exec(trimmed)?.[1];
    if (fence) {
      if (marker && marker.startsWith(fence) && marker === trimmed)
        fence = undefined;
    } else if (marker) {
      fence = marker;
    } else if (/^##\s+/.test(trimmed)) {
      if (active) break;
      active = trimmed === "## " + heading;
      continue;
    }
    if (active) section.push(line);
  }
  return section.join("\n").trim();
}

export function extractCorePromptFromPlan(plan: string) {
  const section = extractMarkdownSection(plan, "Prompt For Xynapse Core");
  const fenced = /^(`{3,}|~{3,})(?:text)?[ \t]*\n([\s\S]*?)\n\1$/i.exec(
    section,
  );
  return (fenced?.[2] ?? section).trim();
}

export function compactLabHistorySummary(raw: string) {
  const output = extractMarkdownSection(raw, "Lab Output");
  const fallback = raw.replace(/^#\s+.*$/m, "");
  const cleaned = (output || fallback)
    .replace(/```[\s\S]*?```/g, "[large block omitted]")
    .replace(/\[[^\]]*omitted[^\]]*\]/gi, "[omitted]")
    .replace(
      /^(read_file|file_search|text_search|write_file|edit_file|bash)\b.*$/gim,
      "",
    )
    .replace(
      /^(runtime route:|runtime env:|runtime state:|workspace root:).*$/gim,
      "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return limitText(cleaned || "No concise Lab summary captured.", 900);
}

export function inferLabHistoryKind(task: string, raw: string) {
  const text = `${task}\n${raw}`.toLowerCase();
  if (text.includes("bvc")) {
    return "bvc";
  }
  if (text.includes("council")) {
    return "council";
  }
  if (text.includes("audit")) {
    return "audit";
  }
  if (text.includes("compare")) {
    return "compare";
  }
  return "research";
}
