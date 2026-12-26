import type { ExtensionContext, Uri } from "vscode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PublicError } from "../../../../core/util/publicError";
import { createRuntimeCommands } from "./paletteCommands";

const ui = vi.hoisted(() => ({
  provider: vi.fn(),
  close: vi.fn(),
  open: vi.fn(),
  show: vi.fn(),
  error: vi.fn(),
  progress: vi.fn(),
  exec: vi.fn(),
  spawn: vi.fn(),
}));
vi.mock("node:child_process", () => ({ execFile: ui.exec, spawn: ui.spawn }));
vi.mock("vscode", () => ({
  ProgressLocation: { Notification: 15 },
  Uri: {
    from: ({ scheme, path }: Uri) => ({
      scheme,
      path,
      query: "",
      toString: () => scheme + ":" + path,
    }),
  },
  workspace: {
    registerTextDocumentContentProvider: ui.provider,
    onDidCloseTextDocument: ui.close,
    openTextDocument: ui.open,
  },
  window: {
    showTextDocument: ui.show,
    showErrorMessage: ui.error,
    withProgress: ui.progress,
  },
}));

function fixture() {
  const subscriptions: { dispose(): void }[] = [];
  const send = vi.fn();
  const command = createRuntimeCommands({ subscriptions } as ExtensionContext, {
    webviewProtocol: { send },
  });
  const tokens: { cancel: () => void; dispose: () => void }[] = [];
  ui.progress.mockImplementation((_, run) => {
    const token = { cancel: vi.fn() as () => void, dispose: vi.fn() };
    tokens.push(token);
    return run(
      {},
      {
        onCancellationRequested(callback: () => void) {
          token.cancel = callback;
          return { dispose: token.dispose };
        },
      },
    );
  });
  const children: {
    kill: () => void;
    finish: (out: string, err?: Error) => void;
  }[] = [];
  ui.exec.mockImplementation((file, args, options, done) => {
    const child = {
      kill: vi.fn(),
      finish: (out: string, err?: Error) => done(err, out, "private stderr"),
    };
    children.push(child);
    return child;
  });
  const runner = (mode: "doctor" | "prompt") =>
    command(mode, async (_id, _signal, _request, palette) => {
      await palette?.collect(
        "native",
        mode === "doctor"
          ? ["doctor", "--output-format", "json"]
          : ["prompt", "test"],
        "private-workspace",
        {
          OPENAI_API_KEY: "private-selected-key",
        },
      );
    });
  const read = (uri?: Uri | void) => {
    expect(uri).toBeTruthy();
    return ui.provider.mock.calls[0][1].provideTextDocumentContent(uri);
  };
  return {
    children,
    tokens,
    send,
    subscriptions,
    command,
    read,
    prompt: runner("prompt"),
    doctor: runner("doctor"),
  };
}

function reply(message: string, extra = {}) {
  return JSON.stringify({
    message,
    iterations: 1,
    model: "private-model",
    usage: { input_tokens: 3, output_tokens: 1 },
    reasoning: "private-thought",
    tool_results: ["private-internal"],
    ...extra,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  ui.open.mockImplementation(async (uri) => ({ uri }));
});

describe("Command palette runtime results", () => {
  it("uses only the final message in a read-only document with an opaque URI", async () => {
    const { children, tokens, send, prompt, read } = fixture();
    const result = prompt("test");
    expect(ui.exec.mock.calls[0][1]).toEqual([
      "--output-format",
      "json",
      "prompt",
      "test",
    ]);
    children[0].finish(
      reply(
        "<think>private-chain</think>\nГотово ✔\nprivate-workspace\nprivate-selected-key\nAuthorization: Bearer private-token",
      ),
    );
    const uri = await result;
    expect(uri).toMatchObject({
      scheme: "xynapse-runtime",
      query: "",
      path: expect.stringMatching(/^\/Response-.*\.txt$/),
    });
    expect(read(uri)).toContain("Xynapse Core response\n\nГотово ✔");
    expect(read(uri)).not.toContain("private");
    expect(String(uri)).not.toContain("private");
    expect(ui.show).toHaveBeenCalledWith(
      { uri },
      { preview: false, preserveFocus: true },
    );
    expect(tokens[0].dispose).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    ui.close.mock.calls[0][0]({ uri });
    expect(read(uri)).toBeUndefined();
  });

  it("isolates concurrent runs, summarizes failed checks and releases content on disposal", async () => {
    const { children, doctor, prompt, read, subscriptions } = fixture();
    const first = doctor();
    const second = prompt("test");
    children[1].finish(reply("result"));
    const response = await second;
    children[0].finish(
      JSON.stringify({
        kind: "doctor",
        has_failures: true,
        checks: [{ name: "config", status: "fail", detail: "private-path" }],
      }),
      Object.assign(new Error("private-executable"), { code: 1 }),
    );
    const report = await first;
    expect(read(report)).toContain(
      "Xynapse runtime diagnostics\n\nConfiguration — Failed",
    );
    expect(read(report)).not.toContain("private");
    expect(read(response)).toContain("result");
    expect(report).not.toEqual(response);
    for (const subscription of subscriptions) subscription?.dispose();
    expect(read(report)).toBeUndefined();
    expect(read(response)).toBeUndefined();
  });

  it("never displays process errors or malformed envelopes as a reply", async () => {
    const { children, prompt, read } = fixture();
    const failed = prompt("test");
    children[0].finish(reply("private-output"), new Error("private-key"));
    expect(read(await failed)).not.toContain("private");
    const malformed = prompt("test");
    children[1].finish('{"message":"private", "reasoning":"private"}');
    expect(read(await malformed)).toContain(
      "Could not read the runtime response",
    );
  });

  it("marks incomplete responses and handles an empty answer", async () => {
    const { children, prompt, read } = fixture();
    const result = prompt("test");
    children[0].finish(reply("partial", { incomplete_reason: "length" }));
    expect(read(await result)).toContain("response limit (length)");
    const empty = prompt("test");
    children[1].finish(reply("<reasoning>private"));
    expect(read(await empty)).toContain("returned no answer");
  });

  it("cancels only the chosen process and ignores late replies", async () => {
    const { tokens, children, prompt, read } = fixture();
    const cancelled = prompt("test");
    const next = prompt("next");
    expect(ui.progress.mock.calls[0][0]).toMatchObject({
      cancellable: true,
      location: 15,
    });
    tokens[0].cancel();
    expect(await cancelled).toBeUndefined();
    expect(children[0].kill).toHaveBeenCalledTimes(1);
    expect(children[1].kill).not.toHaveBeenCalled();
    children[0].finish(reply("private-cancelled"));
    children[1].finish(reply("second"));
    expect(read(await next)).toContain("second");
    expect(ui.open).toHaveBeenCalledTimes(1);
  });

  it("settles cancellation even during delayed startup, with no tab for a dismissed prompt", async () => {
    const { tokens, command } = fixture();
    let resume: () => void = () => {};
    const launch = command("prompt", async (_id, signal, _request, palette) => {
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
      expect(signal.aborted).toBe(true);
      await palette?.collect("native", ["prompt"], "project", {});
    });
    const result = launch();
    tokens[0].cancel();
    expect(await result).toBeUndefined();
    resume();
    await command("prompt", async () => {})();
    expect(ui.exec).not.toHaveBeenCalled();
    expect(ui.open).not.toHaveBeenCalled();
  });

  it("does not turn a nonzero process exit into passing diagnostics", async () => {
    const { doctor, children, read } = fixture();
    const result = doctor();
    children[0].finish(
      JSON.stringify({
        kind: "doctor",
        has_failures: false,
        checks: [{ name: "auth", status: "ok" }],
      }),
      Object.assign(new Error("private"), { code: 1 }),
    );
    expect(read(await result)).toContain("runtime failed");
  });

  it("reports a public configuration error without starting the native process", async () => {
    const { command, read } = fixture();
    const result = command("doctor", async () => {
      throw new PublicError("Open a folder first.");
    });
    expect(read(await result())).toContain("Open a folder first.");
    expect(ui.exec).not.toHaveBeenCalled();
  });

  it("keeps webview launches on their existing event channel with no progress UI or result tab", async () => {
    const { send, command } = fixture();
    const launch = command("doctor", async (id, _, request, palette) => {
      expect(id).toBe("lab-run");
      expect(palette).toBeUndefined();
      throw new PublicError("Open a folder.");
    });
    await launch({ runId: "lab-run" });
    expect(send).toHaveBeenCalledWith(
      "xynapse/labRunEvent",
      expect.objectContaining({
        runId: "lab-run",
        kind: "error",
        text: "Open a folder.\n",
      }),
    );
    expect(ui.progress).not.toHaveBeenCalled();
    expect(ui.show).not.toHaveBeenCalled();
  });

  it("shows a safe startup error and clears content on editor failure", async () => {
    const { command, read } = fixture();
    const launch = command("doctor", async () => {
      throw new Error("private-failure");
    });
    expect(read(await launch())).not.toContain("private");
    ui.show.mockRejectedValueOnce(new Error("private-ui"));
    expect(await launch()).toBeUndefined();
    expect(read(ui.open.mock.calls.at(-1)?.[0])).toBeUndefined();
    expect(ui.error).toHaveBeenCalledWith(
      "Could not open the Xynapse result tab.",
    );
  });
});
