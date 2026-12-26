import type { ChatCompletionChunk } from "openai/resources/index";
import { describe, expect, it, vi } from "vitest";
import { AnthropicApi } from "./Anthropic.js";

const fetchStub = vi.hoisted(() => vi.fn());
vi.mock("../util.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../util.js")>()),
  customFetch: () => fetchStub,
}));

const api = new AnthropicApi({ provider: "anthropic", apiKey: "" });
const body = {
  model: "fixture",
  messages: [{ role: "user" as const, content: "Test" }],
};
const signal = new AbortController().signal;
const start = {
  type: "message_start",
  message: { usage: { input_tokens: 7 }, stop_reason: null },
};
const text = {
  type: "content_block_delta",
  delta: { type: "text_delta", text: "partial" },
};
const reason = (stop_reason: unknown) => ({
  type: "message_delta",
  delta: { stop_reason },
  usage: { output_tokens: 3 },
});
const stop = { type: "message_stop" };

async function stream(...events: unknown[]) {
  const sse = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  fetchStub.mockResolvedValueOnce(new Response(sse));
  const chunks: ChatCompletionChunk[] = [];
  for await (const chunk of api.chatCompletionStream(
    { ...body, stream: true },
    signal,
  )) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("Anthropic finish reasons", () => {
  const toolStart = (index: number) => ({
    type: "content_block_start",
    index,
    content_block: {
      type: "tool_use",
      id: "tool-" + index,
      name: "read",
      input: {},
    },
  });
  const toolStop = (index: number) => ({ type: "content_block_stop", index });
  const toolDelta = (index: number, partial_json: string) => ({
    type: "content_block_delta",
    index,
    delta: { type: "input_json_delta", partial_json },
  });

  it("maps interleaved Anthropic block numbers to consecutive tool indices", async () => {
    const chunks = await stream(
      start,
      toolStart(2),
      toolStart(4),
      toolDelta(4, "{"),
      toolDelta(2, "{}"),
      toolStop(2),
      toolDelta(4, "}"),
      toolStop(4),
      toolStart(5),
      toolStop(5),
      reason("tool_use"),
      stop,
    );
    const calls = chunks.flatMap((c) => c.choices[0]?.delta.tool_calls ?? []);
    expect(calls.map((c) => [c.index, c.id, c.function?.arguments])).toEqual([
      [1, "tool-4", "{"],
      [0, "tool-2", "{}"],
      [1, "tool-4", "}"],
      [2, "tool-5", "{}"],
    ]);
  });
  it("rejects unknown and unclosed tool blocks", async () => {
    await expect(
      stream(start, toolStart(2), toolDelta(3, "{}")),
    ).rejects.toThrow("No matching");
    await expect(stream(start, toolStart(2), stop)).rejects.toThrow("Unclosed");
    await expect(stream(start, toolStart(2), toolStart(2))).rejects.toThrow(
      "repeated",
    );
  });
  it("keeps nonstreamed tool blocks as well as both text segments", async () => {
    fetchStub.mockResolvedValueOnce(
      Response.json({
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "A" },
          toolStart(1).content_block,
          { type: "text", text: "B" },
          toolStart(3).content_block,
        ],
      }),
    );
    const result = await api.chatCompletionNonStream(body, signal);
    expect(result.choices[0].message).toMatchObject({
      content: "AB",
      tool_calls: [
        { id: "tool-1", function: { arguments: "{}" } },
        { id: "tool-3", function: { arguments: "{}" } },
      ],
    });
  });
  it.each([
    ["end_turn", "stop"],
    ["stop_sequence", "stop"],
    ["max_tokens", "length"],
    ["model_context_window_exceeded", "length"],
    ["refusal", "content_filter"],
    ["tool_use", "tool_calls"],
  ])("maps %s in both response modes", async (native, expected) => {
    const chunks = await stream(start, text, reason(native), stop);
    const choices = chunks.flatMap((chunk) => chunk.choices);
    expect(choices.map((c) => c.finish_reason)).toEqual([null, expected]);
    expect(choices[0].delta.content).toBe("partial");
    expect(choices[1].delta).toEqual({});
    expect(chunks.at(-1)).toMatchObject({
      choices: [],
      usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
    });

    fetchStub.mockResolvedValueOnce(
      Response.json({
        id: "fixture",
        stop_reason: native,
        content: [{ type: "text", text: "partial" }],
        usage: { input_tokens: 7, output_tokens: 3 },
      }),
    );
    const result = await api.chatCompletionNonStream(body, signal);
    expect(result.choices[0]).toMatchObject({
      finish_reason: expected,
      message: { content: "partial" },
    });
    expect(result.usage?.total_tokens).toBe(10);
  });

  it.each([undefined, null, "pause_turn", "future_reason"])(
    "does not infer success from %s",
    async (native) => {
      const chunks = await stream(start, text, reason(native), stop);
      expect(
        chunks.flatMap((c) => c.choices.map((v) => v.finish_reason)),
      ).toEqual([null]);
      fetchStub.mockResolvedValueOnce(
        Response.json({ content: [{ text: "partial" }], stop_reason: native }),
      );
      await expect(api.chatCompletionNonStream(body, signal)).rejects.toThrow(
        "supported stop reason",
      );
    },
  );

  it("requires a message_stop even after an end_turn delta", async () => {
    const chunks = await stream(start, text, reason("end_turn"));
    expect(
      chunks.flatMap((c) => c.choices.map((v) => v.finish_reason)),
    ).toEqual([null]);
    expect(chunks.at(-1)?.usage?.total_tokens).toBe(10);
  });

  it("ignores keepalives and metadata without discarding stop details", async () => {
    const chunks = await stream(
      start,
      text,
      { type: "ping" },
      reason("max_tokens"),
      { type: "message_delta", delta: {}, usage: { output_tokens: 4 } },
      stop,
      { type: "ping" },
      { type: "future_metadata" },
    );
    expect(chunks[1].choices[0].finish_reason).toBe("length");
    expect(chunks.at(-1)?.usage?.total_tokens).toBe(11);
  });

  it("rejects content arriving after termination", async () => {
    await expect(stream(start, reason("end_turn"), stop, text)).rejects.toThrow(
      "after message_stop",
    );
  });

  it("does not confirm buffered events after cancellation", async () => {
    const controller = new AbortController();
    const events = [start, text, text, reason("end_turn"), stop];
    const sse = events
      .map((e) => "data: " + JSON.stringify(e) + "\n\n")
      .join("");
    const gen = api.handleStreamResponse(
      new Response(sse),
      body.model,
      controller.signal,
    );
    expect(await gen.next()).toMatchObject({
      value: { choices: [{ finish_reason: null }] },
    });
    controller.abort();
    expect(await gen.next()).toMatchObject({ value: { choices: [] } });
    expect((await gen.next()).done).toBe(true);
  });

  it("leaves tool JSON fragments unconfirmed until the message ends", async () => {
    const chunks = await stream(
      start,
      {
        type: "content_block_start",
        content_block: { type: "tool_use", id: "t", name: "test" },
      },
      {
        type: "content_block_delta",
        delta: { type: "input_json_delta", partial_json: "{}" },
      },
      { type: "content_block_stop" },
      reason("tool_use"),
      stop,
    );
    expect(chunks[0].choices[0].finish_reason).toBeNull();
    expect(chunks[0].choices[0].delta.tool_calls?.[0].function).toEqual({
      name: "test",
      arguments: "{}",
    });
    expect(chunks[1].choices[0].finish_reason).toBe("tool_calls");
  });

  it("rejects contradictory reasons and provider errors", async () => {
    await expect(
      stream(text, reason("max_tokens"), reason("end_turn"), stop),
    ).rejects.toThrow("Conflicting");
    await expect(
      stream(text, reason("end_turn"), { type: "error", error: {} }),
    ).rejects.toThrow();
  });

  it("never reports success for client cancellation", async () => {
    fetchStub.mockResolvedValueOnce(new Response(null, { status: 499 }));
    await expect(
      api.chatCompletionNonStream(body, signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
