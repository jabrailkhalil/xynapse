import { publicErrorMessage } from "../../../../core/util/publicError";
import { runtimeIssueText, type RuntimeIssue } from "./nativeStatus";
import { getRuntimeRequestRunId } from "./prompts";
import {
  sendLabRunEvent,
  type RuntimeDoctorRequest,
  type RuntimePromptRequest,
} from "./protocol";

export function createLabRunId() {
  return "lab-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

// A stop can arrive while awaiting the model configuration or executable
// confirmation, before there is a child process to terminate.
const starting = new Map<string, AbortController>();

export function stopRuntimeLaunch(runId: string) {
  const pending = starting.get(runId);
  if (!pending) return false;
  pending.abort();
  return true;
}

/** A webview posts runtime commands without awaiting their result. Preflight
 * failures need the same terminal event as errors after spawn. */
export function runtimeCommand<
  T extends RuntimeDoctorRequest | RuntimePromptRequest,
>(
  sidebar: Parameters<typeof sendLabRunEvent>[0],
  launch: (runId: string, signal: AbortSignal, request?: T) => Promise<void>,
) {
  return async (request?: T) => {
    const runId = getRuntimeRequestRunId(request) ?? createLabRunId();
    if (starting.has(runId)) return;
    const pending = new AbortController();
    starting.set(runId, pending);
    pending.signal.addEventListener(
      "abort",
      () => {
        sendLabRunEvent(sidebar, {
          runId,
          kind: "error",
          stream: "system",
          text: "Stopped before the runtime started.\n",
        });
      },
      { once: true },
    );
    try {
      await launch(runId, pending.signal, request);
    } catch (error) {
      if (pending.signal.aborted) return;
      sendLabRunEvent(sidebar, {
        runId,
        kind: "error",
        stream: "system",
        text: publicErrorMessage(error) + "\n",
      });
    } finally {
      starting.delete(runId);
    }
  };
}

export function runtimeCompletion(
  runId: string,
  exitCode: number | null,
  issue?: RuntimeIssue,
) {
  return {
    runId,
    kind: issue ? "error" : "end",
    stream: "system",
    exitCode,
    text: issue
      ? "\n" + runtimeIssueText(issue) + "\n"
      : "\nProcess exited with code " + (exitCode ?? "unknown") + "\n",
  } as const;
}
