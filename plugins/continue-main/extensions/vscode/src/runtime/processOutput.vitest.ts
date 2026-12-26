import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { observeRuntimeProcess } from "./processOutput";
import {
  runtimeCommand,
  runtimeCompletion,
  stopRuntimeLaunch,
} from "./runLifecycle";
import { PublicError } from "../../../../core/util/publicError";
import {
  providerEnvSummary,
  recoverToolOnlyConversationTurn,
  sanitizeLabOutput,
} from "./output";
import { sendEnvironmentEvent, sendLabRunEvent } from "./protocol";
import {
  buildWorkspaceAwareLabPrompt,
  getLabAllowedTools,
  getRuntimePermissionMode,
  normalizeEnvironmentClientPermissionMode,
  trimConversationText,
} from "./prompts";

function mockRun(mode: "prompt" | "doctor" = "prompt") {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const callbacks = { onChunk: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
  observeRuntimeProcess(child, callbacks, mode);
  return { child, ...callbacks };
}

describe("runtime streams and event protocol", () => {
  it("prevents a stopped or duplicate preflight from starting a late process", async () => {
    const send = vi.fn();
    const spawn = vi.fn();
    const launch = runtimeCommand(
      { webviewProtocol: { send } },
      async (_, signal) => {
        await Promise.resolve();
        if (!signal.aborted) spawn();
        else throw new Error("late private error");
      },
    );
    const pending = launch({ runId: "pending" });
    const duplicate = launch({ runId: "pending" });
    expect(stopRuntimeLaunch("another")).toBe(false);
    expect(stopRuntimeLaunch("pending")).toBe(true);
    expect(stopRuntimeLaunch("pending")).toBe(true);
    await Promise.all([pending, duplicate]);
    expect(stopRuntimeLaunch("pending")).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].kind).toBe("error");
    expect(send.mock.calls[0][1].text).toContain("Stopped");
    await launch({ runId: "pending" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("preserves visible text across every split in real terminal spinner frames", () => {
    const bytes = Buffer.from(
      "\x1b7\x1b[1G\x1b[2K\x1b[m⠋ 🧬 Xynapse thinking...\x1b[0m\x1b8" +
        "Читаю два файла.\n\nNext\x1b[1G\x1b[2K\x1b[m✔ 🧬 Xynapse incomplete\n\x1b[0m\n",
    );
    for (let size = 1; size <= bytes.length; size++) {
      const { child, onClose } = mockRun();
      for (let offset = 0; offset < bytes.length; offset += size) {
        child.stdout.write(bytes.subarray(offset, offset + size));
      }
      child.stderr.write(
        "Incomplete model response (max_tokens). The available text may be partial.",
      );
      child.emit("close", 0);
      expect(onClose).toHaveBeenCalledWith(
        0,
        "Читаю два файла.\n\nNext\n",
        "max_tokens",
      );
    }
  });

  it("omits a fragmented internal prompt echo without hiding the next response", () => {
    for (const ending of [
      "End of Xynapse internal prompt.",
      "… output truncated for display; full result preserved in session.",
    ]) {
      const bytes = Buffer.from(
        "\x1b[1;32m✓\x1b[0m 📄 Read /project/.xynapse/runtime/prompts/mock.md (lines 1-4 of 4)\n" +
          "Workspace root: /project\nUser task:\nprivate prompt\n" +
          ending +
          "\nActual answer.\n",
      );
      const { child, onClose, onChunk } = mockRun();
      for (const b of bytes) child.stdout.write(Buffer.from([b]));
      child.emit("close", 0);
      expect(onClose).toHaveBeenCalledWith(0, "Actual answer.\n");
      expect(JSON.stringify(onChunk.mock.calls)).not.toContain("private");
    }
  });

  it("preserves plain line endings when each line break has its own pipe write", () => {
    const { child, onClose } = mockRun();
    for (const text of ["First", "\n", "Second", "\n\n", "Third"])
      child.stdout.write(text);
    child.emit("close", 0);
    expect(onClose).toHaveBeenCalledWith(0, "First\nSecond\n\nThird");
  });

  it("reports a preflight failure through the request's run ID without exposing secrets", async () => {
    const send = vi.fn();
    const sidebar = { webviewProtocol: { send } };
    for (const error of [
      new PublicError("Choose an available profile."),
      new Error("secret-contents"),
    ]) {
      await runtimeCommand(sidebar, async () => {
        throw error;
      })({ runId: "pending" });
    }
    expect(send).toHaveBeenCalledTimes(2);
    for (const [, event] of send.mock.calls) {
      expect(event).toMatchObject({
        runId: "pending",
        kind: "error",
        stream: "system",
      });
      expect(event.text).not.toContain("secret-contents");
    }
    expect(send.mock.calls[0][1].text).toContain(
      "Choose an available profile.",
    );
  });

  it("keeps live output and identifies a real length warning across arbitrary stderr chunks", () => {
    const warning =
      "Incomplete model response (length). The available text may be partial.\r\n";
    for (let split = 0; split <= warning.length; split++) {
      const { child, onClose, onChunk } = mockRun();
      child.stdout.write("Ответ");
      expect(onChunk).toHaveBeenCalledWith("stdout", "Ответ");
      child.stderr.write(warning.slice(0, split));
      child.stderr.write(warning.slice(split));
      child.emit("close", 0);
      expect(onClose).toHaveBeenCalledWith(0, "Ответ", "length");
    }
    const event = runtimeCompletion("a", 0, "length");
    expect(event).toMatchObject({ kind: "error", exitCode: 0, runId: "a" });
    expect(event.text).toContain("incomplete");
    expect(runtimeCompletion("a", 0)).toMatchObject({
      kind: "end",
      exitCode: 0,
    });
  });

  it("does not mistake model prose for an incomplete transport", () => {
    const { child, onClose } = mockRun();
    const text =
      "Incomplete model response (length). The available text may be partial.";
    child.stdout.write(text);
    child.emit("close", 0);
    expect(onClose).toHaveBeenCalledWith(0, text);
  });

  it.each([
    ["length", "length"],
    ["max_tokens", "max_tokens"],
    ["unknown_private_data", "incomplete"],
  ])(
    "understands structured incomplete_reason %s and omits the private envelope",
    (reason, issue) => {
      const { child, onClose, onChunk } = mockRun();
      const payload = JSON.stringify({
        message: "partial text",
        model: "test",
        compact: true,
        usage: { input_tokens: 4, output_tokens: 1 },
        incomplete_reason: reason,
        details: "private-fields",
      });
      child.stdout.write(payload.slice(0, 3));
      child.stdout.write(payload.slice(3));
      child.emit("close", 0);
      expect(onClose).toHaveBeenCalledWith(0, "partial text", issue);
      expect(onChunk.mock.calls).toEqual([["stdout", "partial text"]]);
    },
  );

  it("sends only allowlisted doctor fields to the GUI", () => {
    const { child, onChunk, onClose } = mockRun("doctor");
    const response = JSON.stringify({
      kind: "doctor",
      has_failures: true,
      message: "private-summary",
      checks: [
        { name: "auth", status: "fail", details: ["private-credential"] },
        { name: "workspace", status: "ok", cwd: "private-path" },
      ],
    });
    child.stdout.write(response.slice(0, 15));
    child.stderr.write("private-diagnostic");
    child.stdout.write(response.slice(15));
    child.emit("close", 1);
    expect(onClose).toHaveBeenCalledWith(
      1,
      "Credentials — Failed\nWorkspace — OK\n",
      "diagnostics",
    );
    expect(JSON.stringify(onChunk.mock.calls)).not.toContain("private");
  });

  it("recognizes the legacy doctor status lines without forwarding raw details", () => {
    const { child, onClose } = mockRun("doctor");
    child.stdout.write(
      "Doctor\r\n\r\nConfig\r\n  Status           ok\r\n  Details          private\r\n",
    );
    child.emit("close", 0);
    expect(onClose).toHaveBeenCalledWith(0, "Configuration — OK\n");
  });

  it.each([
    "{",
    "private-unknown-response",
    JSON.stringify({
      kind: "doctor",
      has_failures: false,
      checks: [{ name: "auth", status: "fail" }],
    }),
  ])("fails closed on unreadable or contradictory diagnostics", (input) => {
    const { child, onChunk, onClose } = mockRun("doctor");
    child.stdout.write(input);
    child.emit("close", 0);
    expect(onClose).toHaveBeenCalledWith(0, "", "invalid-diagnostics");
    expect(onChunk).not.toHaveBeenCalled();
  });

  it("uses the established event channels and preserves payloads", () => {
    const send = vi.fn();
    const sidebar = { webviewProtocol: { send } };
    const start = {
      kind: "start",
      runId: "synthetic",
      model: "example",
    } as const;
    const end = { kind: "end", runId: "synthetic", exitCode: null } as const;
    sendLabRunEvent(sidebar, start);
    sendEnvironmentEvent(sidebar, end);
    expect(send.mock.calls).toEqual([
      ["xynapse/labRunEvent", start],
      ["xynapse/environmentEvent", end],
    ]);
    expect(() => sendLabRunEvent({}, start)).not.toThrow();
  });

  it("decodes UTF-8 bytes separately on split stdout and stderr", () => {
    const { child, onClose, onChunk } = mockRun();
    const a = Buffer.from("🧬");
    const b = Buffer.from("Я");
    child.stdout.write(a.subarray(0, 2));
    child.stderr.write(b.subarray(0, 1));
    child.stdout.write(a.subarray(2));
    child.stderr.write(b.subarray(1));
    child.emit("close", 0);
    expect(onChunk.mock.calls).toEqual([
      ["stdout", "🧬"],
      ["stderr", "Я"],
    ]);
    expect(onClose).toHaveBeenCalledWith(0, "🧬Я");
  });

  it("reports failed spawn once and ignores its subsequent close", () => {
    const { child, onError, onClose } = mockRun();
    child.emit("error", new Error("could not spawn"));
    child.emit("close", -1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  const message =
    "Xynapse request failed: assistant stream produced no content";
  it.each([
    [1, "File was not created", 1],
    [1, "Edited src/file.ts", 0],
    [null, "Wrote src/file.ts", null],
  ] as const)(
    "checks workspace mutation before recovering %s with %s",
    (code, status, expected) => {
      const { child, onClose } = mockRun();
      child.stdout.write(status + "\n");
      child.stderr.write(message);
      child.emit("close", code);
      expect(onClose.mock.calls[0][0]).toBe(expected);
      expect(onClose.mock.calls[0][1].includes(message)).toBe(expected !== 0);
      const turn = {
        exitCode: code,
        assistant: status + "\n" + message,
        user: "task",
        timestamp: "test",
      };
      expect(recoverToolOnlyConversationTurn(turn).exitCode).toBe(expected);
    },
  );

  it("keeps visible text between independent terminal escape sequences", () => {
    expect(sanitizeLabOutput("\x1b]8;;url\x1b\\title\x1b]8;;\x1b\\")).toBe(
      "title",
    );
  });

  it("reveals configured presence and endpoint origins only", () => {
    const result = providerEnvSummary({
      OPENAI_BASE_URL:
        "https://user:test-private@example.test/private?q=private#private",
      OPENAI_API_KEY: "test-private",
      YANDEX_BASE_URL: "private",
    });
    expect(result).toContain("openai=present");
    expect(result).toContain("openaiBase=https://example.test");
    expect(result).not.toContain("private");
  });
});

describe("runtime prompt boundaries", () => {
  it("retains both ends of a long turn within every context budget", () => {
    const text = "start " + "🧪".repeat(9000) + " end";
    for (const limit of [
      0, 1, 7, 18, 19, 20, 2_000, 3_000, 4_000, 8_000, 12_000,
    ]) {
      const excerpt = trimConversationText(text, limit);
      expect(excerpt.length).toBeLessThanOrEqual(limit);
      expect(Buffer.from(excerpt).toString("utf8")).toBe(excerpt);
      if (limit >= 2000) {
        expect(excerpt).toMatch(
          /^start [\s\S]*\[\.\.\.trimmed\.\.\.\][\s\S]* end$/,
        );
      }
    }
  });

  it("keeps all user text in the current request while bounding previous turns", () => {
    const task = "a".repeat(15_000);
    const history = [
      {
        timestamp: "0",
        exitCode: 0,
        user: "u".repeat(30_000),
        assistant: "result",
      },
    ];
    const prompt = buildWorkspaceAwareLabPrompt(
      task,
      "/test",
      "read-only",
      false,
      history,
    );
    expect(prompt).toContain(task);
    expect(prompt).not.toContain("u".repeat(2001));
    expect(prompt).toContain("Read-only mode:");
  });

  it("preserves permission defaults and explicit tool selections", () => {
    expect(getRuntimePermissionMode({})).toBe("read-only");
    expect(getLabAllowedTools("read-only")).toBe("read,glob,grep");
    expect(getLabAllowedTools("workspace-write")).toBe(
      "read,glob,grep,edit,write",
    );
    expect(getLabAllowedTools("danger-full-access", "read")).toBe("read");
    expect(normalizeEnvironmentClientPermissionMode({})).toBe("default");
    expect(
      normalizeEnvironmentClientPermissionMode({ permissionMode: "plan" }),
    ).toBe("plan");
  });
});
