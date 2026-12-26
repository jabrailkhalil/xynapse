import {
  type RuntimePromptRequest,
  type RuntimeDoctorRequest,
  type EnvironmentOpenRequest,
  type RuntimePermissionMode,
  type CoreConversationTurn,
} from "./protocol";

export function getRuntimePermissionMode(
  request?: RuntimePromptRequest,
): RuntimePermissionMode {
  if (
    request &&
    typeof request === "object" &&
    request.permissionMode === "danger-full-access"
  ) {
    return "danger-full-access";
  }
  if (
    request &&
    typeof request === "object" &&
    request.permissionMode === "workspace-write"
  ) {
    return "workspace-write";
  }
  return "read-only";
}

export function getLabAllowedTools(
  permissionMode: RuntimePermissionMode,
  requestedAllowedTools?: string,
) {
  if (requestedAllowedTools !== undefined) {
    return requestedAllowedTools;
  }

  if (permissionMode === "danger-full-access") {
    return undefined;
  }
  return permissionMode === "workspace-write"
    ? "read,glob,grep,edit,write"
    : "read,glob,grep";
}

export function buildWorkspaceAwareLabPrompt(
  prompt: string,
  cwd: string,
  permissionMode: RuntimePermissionMode,
  planMode = false,
  previousTurns: CoreConversationTurn[] = [],
  previousDiscussion?: string,
  runtimeRules?: string,
) {
  const modeInstruction = planMode
    ? "Plan mode: inspect the workspace and produce a concrete implementation plan only. Do not edit files and do not run commands."
    : permissionMode === "danger-full-access"
    ? "Full access mode: you may inspect, edit files, and use runtime tools for this workspace task. Keep changes scoped and explain dangerous actions before using them."
    : permissionMode === "workspace-write"
    ? "You may inspect and edit files inside this workspace only. Before writing, identify the target files, keep changes minimal, and do not modify files outside the workspace."
    : "Read-only mode: inspect files and explain results, but do not edit files.";
  const actionInstruction =
    planMode || permissionMode === "read-only"
      ? ""
      : "When the user asks to create, fix, change, or improve files, use write_file/edit_file to complete the change before the final answer. If the user says a previous result is wrong, inspect the file and apply a concrete correction; do not merely defend the existing file unless there is a specific blocker.";
  const launchInstruction =
    planMode || permissionMode === "read-only"
      ? ""
      : "Do not open created files, browser windows, terminals, or external applications after writing files unless the user explicitly asks to run or open them.";
  const outputInstruction =
    "Do not echo full file contents, large tool outputs, prompt files, or raw logs in the final answer. Summarize paths, changes, and checks briefly.";

  return [
    `Workspace root: ${cwd}`,
    modeInstruction,
    permissionMode === "danger-full-access"
      ? "Use file/search tools first. Shell/runtime tools are available only in full access mode after the user explicitly selected and confirmed this mode."
      : "Use the workspace file tools first: glob_search/grep_search/read_file for inspection, and edit_file/write_file only when edit mode is enabled. Do not use shell/bash in this embedded panel unless full access mode is selected.",
    actionInstruction,
    launchInstruction,
    outputInstruction,
    runtimeRules?.trim() ? `Active Xynapse rules:\n${runtimeRules.trim()}` : "",
    formatCoreConversationContext(previousTurns),
    formatUiConversationContext(previousDiscussion),
    "User task:",
    prompt.trim(),
    "End of Xynapse internal prompt.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function getRuntimeRequestRunId(
  request?: RuntimePromptRequest | RuntimeDoctorRequest,
) {
  if (request && typeof request === "object" && "runId" in request) {
    return request.runId;
  }
  return undefined;
}

export function isCoreRuntimeRequest(request?: RuntimePromptRequest) {
  return !(request && typeof request === "object" && request.surface === "lab");
}

export function trimConversationText(text: string, limit = 12_000) {
  if (text.length <= limit) return text;
  if (limit <= 0) return "";
  const marker = "\n\n[...trimmed...]\n\n";
  const remaining = Math.max(0, limit - marker.length);
  // Keep the old 2,000-character prefix on long excerpts. Charge the marker
  // against the same budget and never split an emoji between UTF-16 halves.
  const head = Math.min(2_000, Math.floor(remaining / 2));
  const tail = remaining - head;
  if (!remaining) return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
  return (
    text.slice(0, head).replace(/[\uD800-\uDBFF]$/, "") +
    marker +
    text.slice(text.length - tail).replace(/^[\uDC00-\uDFFF]/, "")
  );
}

function formatCoreConversationContext(turns: CoreConversationTurn[]) {
  const recent = turns.slice(-5);
  if (recent.length === 0) {
    return "";
  }

  const transcript = recent
    .map((turn, index) =>
      [
        `Turn ${index + 1}:`,
        `User: ${trimConversationText(turn.user, 2_000)}`,
        `Xynapse: ${trimConversationText(turn.assistant, 3_000)}`,
      ].join("\n"),
    )
    .join("\n\n");

  return [
    "Previous Xynapse Core conversation context follows. Treat the current task as a continuation of this same workspace conversation when it refers to previous files, errors, fixes, or runs.",
    transcript,
  ].join("\n\n");
}

function formatUiConversationContext(previousDiscussion?: string) {
  const trimmed = previousDiscussion?.trim();
  if (!trimmed) {
    return "";
  }

  return [
    "Recent Xynapse chat discussion follows. Use it as additional context for references to what was discussed in the IDE chat.",
    trimConversationText(trimmed, 8_000),
  ].join("\n\n");
}

export function normalizeEnvironmentClientPermissionMode(
  request?: EnvironmentOpenRequest,
): "default" | "plan" | "acceptEdits" | "dontAsk" | "bypassPermissions" {
  const requested = request?.permissionMode;
  if (
    requested === "default" ||
    requested === "plan" ||
    requested === "acceptEdits" ||
    requested === "dontAsk" ||
    requested === "bypassPermissions"
  ) {
    return requested;
  }

  return "default";
}
