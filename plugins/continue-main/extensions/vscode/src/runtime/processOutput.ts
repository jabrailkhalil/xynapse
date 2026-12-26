import type { ChildProcess } from "node:child_process";
import { terminalOutput } from "./terminalOutput";
import {
  doctorSummary,
  nativeJsonReply,
  stderrIssue,
  type RuntimeIssue,
} from "./nativeStatus";
import {
  buildToolOnlyCompletionMessage,
  cleanRuntimeOutputForChat,
  hasSuccessfulWorkspaceMutation,
  isNoContentAssistantStreamError,
  sanitizeLabOutput,
} from "./output";

type RuntimeProcess = Pick<ChildProcess, "stdout" | "stderr"> & {
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "close", listener: (exitCode: number | null) => void): unknown;
};

type OutputStream = "stdout" | "stderr";
type ProcessCallbacks = {
  onChunk(stream: OutputStream, text: string): void;
  onError(error: Error): void;
  onClose(exitCode: number | null, output: string, issue?: RuntimeIssue): void;
};

/**
 * Node emits "close" after a failed spawn's "error". Send one terminal
 * event and save history only for a run that actually completed.
 */
export function observeRuntimeProcess(
  child: RuntimeProcess,
  callbacks: ProcessCallbacks,
  mode: "prompt" | "doctor" = "prompt",
) {
  const output: string[] = [];
  const deferred: string[] = [];
  let issue: RuntimeIssue | undefined;
  let ended = false;
  let stderr = "";
  let pending = "";
  let streaming = false;
  let conflictingError = false;
  function emit(stream: OutputStream, text: string) {
    if (!text) return;
    output.push(text);
    callbacks.onChunk(stream, text);
  }
  const stdout = terminalOutput((text) => emit("stdout", text));

  function consumeErrorLine(line: string) {
    const text = cleanRuntimeOutputForChat(sanitizeLabOutput(line));
    const warning = stderrIssue(text);
    if (warning) {
      issue = warning;
    } else if (isNoContentAssistantStreamError(text)) {
      deferred.push(text);
    } else {
      if (
        /\b(error|failed|denied)\b/i.test(text) &&
        !text.startsWith("[error-kind:")
      )
        conflictingError = true;
      emit("stderr", text);
    }
  }

  // Keep the normal CLI prompt live. Only diagnostics and a possible JSON
  // envelope (e.g. an explicitly configured wrapper) need a complete object.
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    if (ended) return;
    if (mode === "doctor") {
      if (pending.length + chunk.length > 1024 * 1024)
        issue = "invalid-diagnostics";
      else if (!issue) pending += chunk;
      return;
    }
    if (!streaming) {
      pending += chunk;
      const start = pending.trimStart();
      if ((!start || start.startsWith("{")) && pending.length < 1024 * 1024)
        return;
      chunk = pending;
      pending = "";
      streaming = true;
    }
    stdout.push(chunk);
  });
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    if (ended || mode === "doctor") return;
    stderr += chunk;
    let newline: number;
    while ((newline = stderr.indexOf("\n")) >= 0) {
      consumeErrorLine(stderr.slice(0, newline + 1));
      stderr = stderr.slice(newline + 1);
    }
    if (stderr.length > 64 * 1024) {
      consumeErrorLine(stderr);
      stderr = "";
    }
  });
  child.once("error", (error) => {
    if (ended) return;
    ended = true;
    callbacks.onError(error);
  });
  child.once("close", (code) => {
    if (ended) return;
    ended = true;
    if (mode === "doctor") {
      const checked = doctorSummary(issue ? "" : pending);
      issue = checked.issue;
      emit("stdout", checked.text);
    } else {
      if (pending) {
        const reply = nativeJsonReply(pending);
        issue ??= reply?.issue;
        emit(
          "stdout",
          cleanRuntimeOutputForChat(sanitizeLabOutput(reply?.text ?? pending)),
        );
      }
      stdout.finish();
      if (stderr) consumeErrorLine(stderr);
    }
    if (
      !issue &&
      !conflictingError &&
      deferred.length &&
      code !== null &&
      code !== 0
    ) {
      const current = output.join("");
      if (hasSuccessfulWorkspaceMutation(current)) {
        emit("stdout", buildToolOnlyCompletionMessage(current));
        callbacks.onClose(0, output.join(""));
        return;
      }
    }
    for (const text of deferred) emit("stderr", text);
    if (issue) callbacks.onClose(code, output.join(""), issue);
    else callbacks.onClose(code, output.join(""));
  });
}
