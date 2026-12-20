import type { ChatMessage, PromptLog } from "core";
import type { Message } from "core/protocol/messenger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isJetBrains } from "../util";
import { IdeMessenger } from "./IdeMessenger";

vi.mock("../util", () => ({ isJetBrains: vi.fn(() => false) }));

const request = { title: "Test", messages: [], completionOptions: {} };
const log: PromptLog = {
  modelTitle: "Test",
  modelProvider: "local",
  prompt: "question",
  completion: "answer",
};
const finished = { done: true, value: undefined };

function message(content: string): ChatMessage {
  return { role: "assistant", content };
}

function reply(messageId: string, data: unknown) {
  window.dispatchEvent(
    new MessageEvent("message", { data: { messageId, data } }),
  );
}

function chunk(id: string, text: string) {
  reply(id, { status: "success", done: false, content: message(text) });
}

function done(id: string) {
  reply(id, { status: "success", done: true, content: log });
}

function setup() {
  const postMessage = vi.fn<(msg: Message) => void>();
  vi.stubGlobal("vscode", { postMessage });
  const messenger = new IdeMessenger();
  const controller = new AbortController();
  const listen = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const onAbort = vi.spyOn(controller.signal, "addEventListener");
  const offAbort = vi.spyOn(controller.signal, "removeEventListener");
  const stream = messenger.llmStreamChat(request, controller.signal);
  const id = () => postMessage.mock.calls[0][0].messageId;

  function expectDetached() {
    const handler = listen.mock.calls.find(([type]) => type === "message")?.[1];
    const cancel = onAbort.mock.calls.find(([type]) => type === "abort")?.[1];
    expect(handler).toBeTypeOf("function");
    expect(cancel).toBeTypeOf("function");
    expect(remove).toHaveBeenCalledWith("message", handler);
    expect(offAbort).toHaveBeenCalledWith("abort", cancel);
    expect(vi.getTimerCount()).toBe(0);
  }

  return { messenger, postMessage, controller, stream, id, expectDetached };
}

describe("IdeMessenger streaming", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("listens before sending and preserves an immediate final batch and log", async () => {
    const { stream, postMessage, controller, expectDetached } = setup();
    postMessage.mockImplementationOnce(({ messageId }) => {
      chunk(messageId, "a");
      chunk(messageId, "b");
      done(messageId);
      chunk(messageId, "late");
    });

    expect(postMessage).not.toHaveBeenCalled();
    expect(await stream.next()).toEqual({
      done: false,
      value: [message("a"), message("b")],
    });
    expectDetached();
    expect(await stream.next()).toEqual({ done: true, value: log });
    controller.abort();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("stays idle without timers, batches at 50 ms and flushes on completion", async () => {
    const { stream, id, expectDetached } = setup();
    const first = stream.next();
    expect(vi.getTimerCount()).toBe(0);
    chunk(id(), "one");
    expect((await first).value).toEqual([message("one")]);

    const read = vi.fn();
    const second = stream.next().then(read);
    expect(vi.getTimerCount()).toBe(0);
    chunk(id(), "two");
    chunk(id(), "three");
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(49);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(read).toHaveBeenCalledWith({
      done: false,
      value: [message("two"), message("three")],
    });

    const last = stream.next();
    chunk(id(), "four");
    done(id());
    expectDetached();
    expect((await last).value).toEqual([message("four")]);
    expect(await stream.next()).toEqual({ done: true, value: log });
  });

  it("keeps overlapping streams separate and ignores unrelated events", async () => {
    const { messenger, stream, postMessage, controller, id } = setup();
    const second = messenger.streamRequest("llm/streamChat", request);
    const pending = stream.next();
    const next = second.next();
    window.dispatchEvent(new MessageEvent("message", { data: null }));
    reply("unrelated", { status: "error", error: "other", done: true });
    const other = postMessage.mock.calls[1][0].messageId;
    expect(other).not.toBe(id());
    chunk(other, "only");
    controller.abort();
    done(other);
    expect(await pending).toEqual(finished);
    expect((await next).value).toEqual([message("only")]);
    expect(await second.next()).toEqual({ done: true, value: log });
  });

  it("does not start an already cancelled request", async () => {
    const { stream, controller, postMessage } = setup();
    controller.abort();
    expect(await stream.next()).toEqual(finished);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("cancels a stream independently from an ordinary request retry", async () => {
    const { messenger, postMessage, controller, stream } = setup();
    vi.spyOn(console, "log").mockImplementation(() => {});
    postMessage.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    const ping = messenger.request("ping", "ping");
    const chat = stream.next();
    controller.abort();
    expect(await chat).toEqual(finished);
    const response = { status: "success", content: "pong", done: true };
    postMessage.mockImplementationOnce(({ messageId }) =>
      reply(messageId, response),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ping).toEqual(response);
    expect(postMessage.mock.calls.map(([msg]) => msg.messageType)).toEqual([
      "ping",
      "llm/streamChat",
      "abort",
      "ping",
    ]);
  });

  it("never resends a request that completed synchronously before a bridge failure", async () => {
    const { stream, postMessage, expectDetached } = setup();
    postMessage.mockImplementationOnce(({ messageId }) => {
      done(messageId);
      throw new Error("offline");
    });
    expect(await stream.next()).toEqual({ done: true, value: log });
    expectDetached();
    expect(postMessage).toHaveBeenCalledOnce();
  });

  it.each(["abort", "return", "throw"])(
    "interrupts pending next() on %s without a host reply",
    async (action) => {
      const { stream, controller, postMessage, id, expectDetached } = setup();
      const pending = stream.next();
      if (action === "abort") {
        controller.abort();
      } else if (action === "return") {
        expect(await stream.return(undefined)).toEqual(finished);
      } else {
        await expect(stream.throw(new Error("reader failed"))).rejects.toThrow(
          "reader failed",
        );
      }
      expectDetached();
      controller.abort();
      expect(postMessage).toHaveBeenCalledTimes(2);
      expect(postMessage).toHaveBeenLastCalledWith({
        messageType: "abort",
        data: undefined,
        messageId: id(),
      });
      done(id());
      expect(await pending).toEqual(finished);
      expect(await stream.next()).toEqual(finished);
    },
  );

  it("discards queued data and cancels a pending flush immediately", async () => {
    const { stream, controller, id, expectDetached } = setup();
    const first = stream.next();
    chunk(id(), "sent");
    await first;
    const pending = stream.next();
    chunk(id(), "discarded");
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    expectDetached();
    expect(await pending).toEqual(finished);
  });

  it("stops the underlying stream when iteration ends at a yield", async () => {
    const { stream, postMessage, id, expectDetached } = setup();
    postMessage.mockImplementationOnce(({ messageId }) =>
      chunk(messageId, "a"),
    );
    for await (const batch of stream) {
      expect(batch).toEqual([message("a")]);
      break;
    }
    expectDetached();
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        messageType: "abort",
        messageId: id(),
      }),
    );
  });

  it("interrupts a pending batch on host error and ignores a late completion", async () => {
    const { stream, id, controller, postMessage, expectDetached } = setup();
    const first = stream.next();
    chunk(id(), "one");
    await first;
    const pending = stream.next();
    chunk(id(), "two");
    reply(id(), { status: "error", error: "premature close", done: true });
    expectDetached();
    done(id());
    controller.abort();
    await expect(pending).rejects.toThrow("premature close");
    expect(postMessage).toHaveBeenCalledOnce();
  });

  it.each([
    [
      { done: true, status: "error", error: "premature close" },
      "premature close",
    ],
    [{ done: true, status: "error", error: "" }, "stream failed"],
    [{ done: true, status: "error" }, "stream failed"],
    [{ done: false, status: "success" }, "Invalid stream response"],
    [null, "Invalid stream response"],
  ])(
    "rejects a failed or malformed response and detaches",
    async (response, reason) => {
      const { stream, id, expectDetached } = setup();
      const first = stream.next();
      reply(id(), response);
      expectDetached();
      await expect(first).rejects.toThrow(reason);
      expect(await stream.next()).toEqual(finished);
    },
  );

  it("accepts a synchronous JetBrains reply with the same request ID", async () => {
    const { stream, expectDetached } = setup();
    vi.stubGlobal("vscode", undefined);
    vi.mocked(isJetBrains).mockReturnValueOnce(true);
    const send = vi.fn((_type: string, _data: unknown, messageId: string) =>
      done(messageId),
    );
    vi.stubGlobal("postIntellijMessage", send);
    expect(await stream.next()).toEqual({ done: true, value: log });
    expect(send).toHaveBeenCalledWith(
      "llm/streamChat",
      request,
      expect.any(String),
    );
    expectDetached();
  });

  it("closes immediately when no IDE bridge is available", async () => {
    const { stream, expectDetached } = setup();
    vi.stubGlobal("vscode", undefined);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(stream.next()).rejects.toThrow("Unable to send");
    expectDetached();
  });

  it("keeps the original request ID when the bridge recovers", async () => {
    const { stream, postMessage, id, expectDetached } = setup();
    vi.spyOn(console, "log").mockImplementation(() => {});
    postMessage.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    postMessage.mockImplementationOnce(({ messageId }) => done(messageId));
    const pending = stream.next();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ done: true, value: log });
    expect(postMessage.mock.calls[1][0].messageId).toBe(id());
    expectDetached();
  });

  it("finishes cancellation if the IDE bridge disappears mid-request", async () => {
    const { stream, controller, postMessage, expectDetached } = setup();
    const pending = stream.next();
    postMessage.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    controller.abort();
    expect(await pending).toEqual(finished);
    expectDetached();
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it("cancels a scheduled delivery retry before it can send a stale request", async () => {
    const { stream, controller, postMessage, expectDetached } = setup();
    vi.spyOn(console, "log").mockImplementation(() => {});
    postMessage.mockImplementationOnce(() => {
      throw new Error("offline");
    });
    const pending = stream.next();
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    expectDetached();
    await vi.runAllTimersAsync();
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(await pending).toEqual(finished);
  });

  it("rejects after delivery retries without logging bridge error details", async () => {
    const { stream, postMessage, expectDetached } = setup();
    const info = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    postMessage.mockImplementation(() => {
      throw new Error("private test text");
    });
    const failed = expect(stream.next()).rejects.toThrow("Unable to send");
    await vi.runAllTimersAsync();
    await failed;
    expectDetached();
    expect(postMessage).toHaveBeenCalledTimes(6);
    expect(info.mock.calls.flat().map(String).join(" ")).not.toContain(
      "private test text",
    );
    expect(error).not.toHaveBeenCalled();
  });
});
