import { describe, expect, test, vi } from "vitest";
import { GeminiApi } from "../apis/Gemini.js";

const mockFetch = vi.hoisted(() => vi.fn());
vi.mock("@xynapse/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xynapse/fetch")>()),
  fetchwithRequestOptions: mockFetch,
  patchedFetch: mockFetch,
}));

const api = new GeminiApi({ provider: "gemini", apiKey: "" });
const body = { model: "gemini-test", messages: [] };
const signal = new AbortController().signal;

async function stream(raw: string, fragmented = false) {
  const response = fragmented
    ? new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of new TextEncoder().encode(raw)) {
              controller.enqueue(Uint8Array.of(byte));
            }
            controller.close();
          },
        }),
      )
    : new Response(raw);
  mockFetch.mockResolvedValueOnce(response);
  const chunks = [];
  for await (const chunk of api.chatCompletionStream(
    { ...body, stream: true },
    signal,
  )) {
    chunks.push(chunk);
  }
  return chunks;
}

async function nonStream(frames: unknown[]) {
  mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(frames)));
  return (await api.chatCompletionNonStream(body, signal)).choices[0];
}

describe("Gemini completion evidence", () => {
  test.each([
    ["STOP", "stop"],
    ["MAX_TOKENS", "length"],
    ["SAFETY", "content_filter"],
    ["RECITATION", "content_filter"],
    ["OTHER", null],
    ["FINISH_REASON_UNSPECIFIED", null],
    ["MALFORMED_FUNCTION_CALL", null],
    [undefined, null],
  ] as const)(
    "maps %s without inferring completion from text",
    async (finishReason, expected) => {
      const frames = [
        { candidates: [{ content: { parts: [{ text: "partial" }] } }] },
        { candidates: [{ finishReason }] },
        {
          usageMetadata: {
            promptTokenCount: 6,
            candidatesTokenCount: 2,
            totalTokenCount: 8,
          },
        },
      ];
      const chunks = await stream(JSON.stringify(frames));
      const choices = chunks.flatMap((chunk) => chunk.choices);
      expect(choices[0]).toMatchObject({
        delta: { content: "partial" },
        finish_reason: null,
      });
      expect(choices.map((choice) => choice.finish_reason)).toEqual(
        expected ? [null, expected] : [null],
      );
      expect(chunks.at(-1)).toMatchObject({
        choices: [],
        usage: { total_tokens: 8 },
      });
      expect(await nonStream(frames)).toMatchObject({
        finish_reason: expected,
        message: { content: "partial" },
      });
    },
  );

  test("keeps thought summaries separate across arbitrary byte boundaries", async () => {
    const answer = 'ответ },{ "A" \\ []';
    const frames = [
      {
        candidates: [
          { content: { parts: [{ text: "internal", thought: true }] } },
        ],
      },
      {
        candidates: [
          {
            content: { parts: [{ text: answer, thoughtSignature: "sig" }] },
            finishReason: "STOP",
          },
        ],
      },
      {
        usageMetadata: {
          promptTokenCount: 5,
          thoughtsTokenCount: 7,
          candidatesTokenCount: 3,
          totalTokenCount: 15,
        },
      },
    ];
    const chunks = await stream(JSON.stringify(frames, null, 2), true);
    const choices = chunks.flatMap((chunk) => chunk.choices);
    expect(choices.map((choice) => choice.delta.content).join("")).toBe(answer);
    expect(choices[0].delta).toMatchObject({ reasoning_content: "internal" });
    expect(choices[1].delta).toMatchObject({
      extra_content: { google: { thought_signature: "sig" } },
    });
    expect(choices.at(-1)?.finish_reason).toBe("stop");
    expect(chunks.at(-1)?.usage).toMatchObject({
      prompt_tokens: 5,
      completion_tokens: 10,
      completion_tokens_details: { reasoning_tokens: 7 },
    });
    expect(await nonStream(frames)).toMatchObject({
      finish_reason: "stop",
      message: { content: answer, reasoning_content: "internal" },
    });
  });

  test("identifies prompt filtering even without candidates", async () => {
    const frames = [{ promptFeedback: { blockReason: "SAFETY" } }];
    expect(await nonStream(frames)).toMatchObject({
      finish_reason: "content_filter",
      message: { content: "" },
    });
  });

  test("keeps signed function calls distinct from completed text", async () => {
    const part = {
      functionCall: { id: "call", name: "lookup", args: { query: "x" } },
      thoughtSignature: "signature",
    };
    const frames = [
      { candidates: [{ content: { parts: [part] } }] },
      { candidates: [{ finishReason: "STOP" }] },
    ];
    const choices = (await stream(JSON.stringify(frames))).flatMap(
      (chunk) => chunk.choices,
    );
    expect(choices.map((choice) => choice.finish_reason)).toEqual([
      null,
      "tool_calls",
    ]);
    expect(await nonStream(frames)).toMatchObject({
      finish_reason: "tool_calls",
      message: {
        tool_calls: [
          {
            id: "call",
            function: { name: "lookup", arguments: '{"query":"x"}' },
            extra_content: { google: { thought_signature: "signature" } },
          },
        ],
      },
    });
  });

  test("rejects incomplete terminal objects and provider errors", async () => {
    await expect(
      stream('[{"candidates":[{"finishReason":"STOP"}]'),
    ).rejects.toThrow("Incomplete Gemini response");
    await expect(stream('[{"error":{"message":"failed"}}]')).rejects.toThrow(
      "failed",
    );
  });
});
