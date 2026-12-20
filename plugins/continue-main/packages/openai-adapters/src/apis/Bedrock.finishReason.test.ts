import type { ChatCompletionChunk } from "openai/resources/index";
import { describe, expect, it, vi } from "vitest";
import { BedrockApi } from "./Bedrock.js";

const body = {
  model: "fixture",
  messages: [{ role: "user" as const, content: "Test" }],
};
const signal = new AbortController().signal;
const text = { contentBlockDelta: { delta: { text: "partial" } } };
const stop = (stopReason: unknown) => ({ messageStop: { stopReason } });

function mockApi(...events: unknown[]) {
  const api = new BedrockApi({ provider: "bedrock" });
  // Stub the client factory before credentials or networking are involved.
  api.getClient = vi.fn().mockResolvedValue({
    send: vi.fn().mockResolvedValue({ stream: events }),
  });
  return api;
}

async function stream(api: BedrockApi, controllerSignal = signal) {
  const chunks: ChatCompletionChunk[] = [];
  for await (const chunk of api.chatCompletionStream(
    { ...body, stream: true },
    controllerSignal,
  )) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("Bedrock finish reasons", () => {
  it.each([
    ["end_turn", "stop"],
    ["stop_sequence", "stop"],
    ["max_tokens", "length"],
    ["model_context_window_exceeded", "length"],
    ["guardrail_intervened", "content_filter"],
    ["content_filtered", "content_filter"],
    ["tool_use", "tool_calls"],
  ])("maps %s in both response modes", async (native, expected) => {
    const api = mockApi(text, stop(native), { metadata: { usage: {} } });
    const chunks = await stream(api);
    const choices = chunks.flatMap((chunk) => chunk.choices);
    expect(choices.map((c) => c.finish_reason)).toEqual([null, expected]);
    expect(choices[0].delta.content).toBe("partial");
    expect(choices[1].delta).toEqual({});

    const result = await api.chatCompletionNonStream(body, signal);
    expect(result.choices[0]).toMatchObject({
      finish_reason: expected,
      message: { content: "partial" },
    });
  });

  it.each([
    undefined,
    null,
    "malformed_model_output",
    "malformed_tool_use",
    "future_reason",
  ])("does not turn %s into success", async (native) => {
    const api = mockApi(text, stop(native));
    const chunks = await stream(api);
    expect(chunks.map((c) => c.choices[0].finish_reason)).toEqual([null]);
    await expect(api.chatCompletionNonStream(body, signal)).rejects.toThrow(
      "supported stop reason",
    );
  });

  it("does not infer success from EOF or a block boundary", async () => {
    const api = mockApi(text, { contentBlockStop: { contentBlockIndex: 0 } });
    expect((await stream(api)).map((c) => c.choices[0].finish_reason)).toEqual([
      null,
    ]);
    await expect(api.chatCompletionNonStream(body, signal)).rejects.toThrow(
      "supported stop reason",
    );
  });

  it("preserves tool deltas without treating them as terminal", async () => {
    const api = mockApi(
      {
        contentBlockStart: {
          start: { toolUse: { toolUseId: "t", name: "test" } },
        },
      },
      { contentBlockDelta: { delta: { toolUse: { input: "{}" } } } },
      stop("tool_use"),
    );
    const chunks = await stream(api);
    expect(chunks.map((c) => c.choices[0].finish_reason)).toEqual([
      null,
      null,
      "tool_calls",
    ]);
    expect(chunks[0].choices[0].delta.tool_calls?.[0].function?.name).toBe(
      "test",
    );
    expect(chunks[1].choices[0].delta.tool_calls?.[0].function?.arguments).toBe(
      "{}",
    );
  });

  it("does not confirm a stream followed by an exception or a second stop", async () => {
    for (const extra of [
      { modelStreamErrorException: {} },
      stop("max_tokens"),
    ]) {
      const api = mockApi(text, stop("end_turn"), extra);
      const gen = api.chatCompletionStream({ ...body, stream: true }, signal);
      expect(await gen.next()).toMatchObject({
        value: { choices: [{ finish_reason: null }] },
      });
      await expect(gen.next()).rejects.toThrow();
    }
  });

  it("leaves a cancelled stream unconfirmed", async () => {
    const controller = new AbortController();
    controller.abort();
    const chunks = await stream(
      mockApi(text, stop("end_turn")),
      controller.signal,
    );
    expect(chunks.map((c) => c.choices[0].finish_reason)).toEqual([null]);
    await expect(
      mockApi(text, stop("end_turn")).chatCompletionNonStream(
        body,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
