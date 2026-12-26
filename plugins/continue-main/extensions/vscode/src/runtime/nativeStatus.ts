/** Native diagnostics can contain paths, environment details and config errors.
 * Only pass known check names, outcomes and safe guidance to the webview. */
const checkNames = new Map([
  ["auth", "Credentials"],
  ["config", "Configuration"],
  ["install source", "Installation"],
  ["workspace", "Workspace"],
  ["sandbox", "Sandbox"],
  ["system", "System"],
]);
const states = new Map([
  ["ok", "OK"],
  ["warn", "Warning"],
  ["fail", "Failed"],
]);

export type RuntimeIssue =
  | "length"
  | "max_tokens"
  | "model_context_window_exceeded"
  | "content_filter"
  | "diagnostics"
  | "invalid-diagnostics"
  | "incomplete";

export function runtimeIssueText(issue: RuntimeIssue) {
  switch (issue) {
    case "diagnostics":
      return "The runtime reported failing checks. Review the diagnostics above.";
    case "invalid-diagnostics":
      return "The runtime returned unreadable diagnostics. Check the configured runtime path and version.";
    case "content_filter":
      return "The provider stopped this response because of a content filter. The available text is incomplete.";
    case "incomplete":
      return "The model response is incomplete. Review the available text before continuing.";
    default:
      return (
        "The model reached its response limit (" +
        issue +
        "). The available text is incomplete."
      );
  }
}

function incompleteReason(reason: unknown): RuntimeIssue {
  switch (reason) {
    case "length":
    case "max_tokens":
    case "model_context_window_exceeded":
    case "content_filter":
      return reason;
    default:
      return "incomplete";
  }
}

/** Match only the CLI's own stderr line. Ordinary assistant output can discuss
 * a finish reason without having actually ended with that reason. */
export function stderrIssue(line: string): RuntimeIssue | undefined {
  const match =
    /^Incomplete model response \(([a-z_]+)\)\. The available text may be partial\.$/.exec(
      line.trim(),
    );
  return match && match[1] ? incompleteReason(match[1]) : undefined;
}

function readValue(raw: string) {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function nativeJsonReply(raw: string) {
  const value = readValue(raw);
  if (
    typeof value?.message !== "string" ||
    typeof value.model !== "string" ||
    !(value.compact === true || Number.isInteger(value.iterations)) ||
    !Number.isInteger(value.usage?.input_tokens) ||
    !Number.isInteger(value.usage?.output_tokens)
  ) {
    return undefined;
  }
  return {
    text: value.message as string,
    issue:
      value.incomplete_reason == null
        ? undefined
        : incompleteReason(value.incomplete_reason),
  };
}

export function doctorSummary(raw: string): {
  text: string;
  issue?: RuntimeIssue;
} {
  const value = readValue(raw);
  const unreadable = { text: "", issue: "invalid-diagnostics" } as const;
  const checks = new Map<string, string>();
  let failed = false;
  function add(name: unknown, status: unknown) {
    if (typeof name !== "string" || typeof status !== "string") return false;
    const label = checkNames.get(name);
    const state = states.get(status);
    if (!label || !state || checks.has(label)) return false;
    failed ||= status === "fail";
    checks.set(label, state);
    return true;
  }
  if (value?.kind === "doctor" && Array.isArray(value.checks)) {
    if (typeof value.has_failures !== "boolean") return unreadable;
    for (const check of value.checks) {
      if (!add(check?.name, check?.status)) return unreadable;
    }
    if (value.has_failures !== failed) return unreadable;
  } else if (
    raw.trimStart().startsWith("Doctor\n") ||
    raw.trimStart().startsWith("Doctor\r\n")
  ) {
    // Older runtimes can return a plain report. Never forward free-form details.
    for (const [, name, status] of raw.matchAll(
      /^([A-Za-z ]+)\r?\n[ \t]+Status[ \t]+([a-z]+)\s*$/gm,
    )) {
      if (!add(name.toLowerCase(), status)) return unreadable;
    }
  } else return unreadable;
  if (!checks.size) return unreadable;
  const lines = [...checks].map(([label, status]) => label + " — " + status);
  if (checks.get("Credentials") === "Warning")
    lines.push("Check the API credentials for the selected provider.");
  if (checks.get("Sandbox") === "Warning")
    lines.push("Check sandbox availability before running tools.");
  return {
    text: lines.join("\n") + "\n",
    issue: failed ? "diagnostics" : undefined,
  };
}
