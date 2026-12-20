import { execFile, spawn, type ChildProcess } from "node:child_process";
import {
  doctorSummary,
  nativeJsonReply,
  runtimeIssueText,
} from "./nativeStatus";
import { cleanRuntimeOutputForChat } from "./output";

export type PaletteMode = "doctor" | "prompt";
const processFailed =
  "The runtime failed. Check the runtime path and selected model, then try again.";

export function stopRuntimeProcess(child: ChildProcess) {
  if (process.platform === "win32" && child.pid) {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", () => child.kill());
  } else {
    child.kill("SIGTERM");
  }
}

function visibleReply(text: string, env: NodeJS.ProcessEnv, cwd: string) {
  let answer = cleanRuntimeOutputForChat(text)
    .replace(
      /<(think|thinking|reasoning|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
      "",
    )
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .trim();
  // Only the final message is eligible. Suppress accidental echoes of host
  // paths and credentials even when present inside that message.
  const hidden = new Set([cwd, env.USERPROFILE, env.HOME]);
  for (const [key, value] of Object.entries(env)) {
    if (
      /(?:API_KEY|AUTH_TOKEN|PASSWORD|SECRET|ACCESS_TOKEN|BASE_URL|YANDEX_FOLDER_ID)$/i.test(
        key,
      )
    )
      hidden.add(value);
  }
  for (const value of hidden) {
    if (!value || value.length < 4) continue;
    answer = answer.replaceAll(value, "[redacted]");
    if (value.includes("\\"))
      answer = answer.replaceAll(value.replaceAll("\\", "/"), "[redacted]");
  }
  return answer.replace(
    /^.*(?:\bBearer\s+\S+|\b(?:Authorization|api[_-]?key|auth[_-]?token|password|secret)\s*["']?\s*[:=]).*$/gim,
    "[redacted]",
  );
}

function paletteText(
  mode: PaletteMode,
  stdout: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
  failed: boolean,
) {
  if (mode === "doctor") {
    const report = doctorSummary(stdout);
    if (failed && !report.issue) return processFailed;
    return report.text + (report.issue ? runtimeIssueText(report.issue) : "");
  }
  const reply = nativeJsonReply(stdout);
  if (!reply)
    return "Could not read the runtime response. Check the runtime path and version.";
  const message = visibleReply(reply.text, env, cwd);
  const warning = reply.issue ? runtimeIssueText(reply.issue) : "";
  return (
    [warning, message].filter(Boolean).join("\n\n") ||
    "The runtime returned no answer."
  );
}

/** A palette command has no streaming transcript. Request the final JSON
 * envelope and never fall back to raw stdout, stderr or an execFile error. */
export function collectPaletteOutput(
  mode: PaletteMode,
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string> {
  const command =
    mode === "doctor" ? args : ["--output-format", "json", ...args];
  return new Promise((resolve) => {
    if (signal.aborted) return resolve("");
    const child = execFile(
      executable,
      command,
      {
        cwd,
        env,
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout) => {
        signal.removeEventListener("abort", cancel);
        if (signal.aborted) return resolve("");
        if (error && !(mode === "doctor" && error.code === 1)) {
          resolve(processFailed);
          return;
        }
        resolve(paletteText(mode, stdout, env, cwd, !!error));
      },
    );
    // Match the webview's non-interactive launch and avoid waiting for stdin.
    child.stdin?.end();
    function cancel() {
      resolve("");
      stopRuntimeProcess(child);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}
