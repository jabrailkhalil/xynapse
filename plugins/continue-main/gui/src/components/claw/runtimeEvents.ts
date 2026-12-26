import type { ToWebviewFromIdeProtocol } from "core/protocol/ideWebview";

type RuntimeEvent = ToWebviewFromIdeProtocol["xynapse/labRunEvent"][0];
export type LabRunStatus = "idle" | "running" | "done" | "error";
export type CoreRunMode = "plan" | "workspace-write" | "danger-full-access";
type LabOutputChunk = {
  id: string;
  stream: NonNullable<RuntimeEvent["stream"]>;
  text: string;
};

export type LabRunState = {
  runId?: string;
  status: LabRunStatus;
  title: string;
  cwd?: string;
  model?: string;
  exitCode?: number | null;
  output: LabOutputChunk[];
};

export const DEFAULT_CORE_RUN_STATE: LabRunState = {
  status: "idle",
  title: "Ready for Core run",
  output: [],
};

export function createClientRunId() {
  return `lab-ui-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Keep a bounded tail in the UI. The host writes the full run report.
export const MAX_LOG_CHARS = 100_000;
const MAX_CHUNKS = 512;

function append(output: LabOutputChunk[], event: RuntimeEvent) {
  if (!event.text) return output;
  const text = event.text.slice(-MAX_LOG_CHARS);
  let length = text.length;
  let index = output.length;
  while (index && output.length - index < MAX_CHUNKS - 1) {
    const next = output[index - 1].text.length;
    if (length + next > MAX_LOG_CHARS) break;
    length += next;
    index--;
  }
  const id = String(1 + Number(output[output.length - 1]?.id ?? 0));
  return [
    ...output.slice(index),
    { id, text, stream: event.stream ?? "system" },
  ];
}

/** Ignore delayed chunks or duplicate exits after the run has terminated. */
export function reduceRuntimeEvent(
  previous: LabRunState,
  event: RuntimeEvent,
  title: string,
): LabRunState {
  if (event.kind === "start") {
    if (previous.runId === event.runId) return previous;
    return {
      runId: event.runId,
      status: "running",
      title: event.title ?? title,
      cwd: event.cwd,
      model: event.model,
      output: append([], event),
    };
  }
  if (
    (previous.runId && previous.runId !== event.runId) ||
    previous.status === "done" ||
    previous.status === "error"
  )
    return previous;
  const status =
    event.kind === "chunk"
      ? "running"
      : event.kind === "end" && event.exitCode === 0
        ? "done"
        : "error";
  return {
    ...previous,
    runId: event.runId,
    status,
    exitCode: event.exitCode,
    output: append(previous.output, event),
  };
}
