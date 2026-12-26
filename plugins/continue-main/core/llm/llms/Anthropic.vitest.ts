import { afterEach, describe, expect, test, vi } from "vitest";
import { ILLM } from "../../index.js";
import Anthropic from "./Anthropic.js";

describe("Anthropic response blocks", () => {
  const model = "claude-sonnet-4-5";
  const create = () => new Anthropic({ apiKey: "test-api-key", model });
  const eventResponse = (events: object[]) =>
    new Response(
      events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""),
    );
  const answer = {
    content: [
      { type: "thinking", thinking: "analysis", signature: "signed" },
      { type: "redacted_thinking", data: "hidden" },
      { type: "text", text: "First" },
      { type: "text", text: " second" },
      { type: "tool_use", id: "call", name: "read", input: { file: "a" } },
    ],
    stop_reason: "tool_use",
    usage: { input_tokens: 3, output_tokens: 4 },
  };

  test("preserves all nonstream blocks with usage attached once", async () => {
    const messages = [];
    for await (const message of create().handleResponse(
      new Response(JSON.stringify(answer)),
      false,
    ))
      messages.push(message);
    expect(messages).toMatchObject([
      { role: "thinking", content: "analysis", signature: "signed" },
      { role: "thinking", content: "", redactedThinking: "hidden" },
      { role: "assistant", content: "First" },
      { role: "assistant", content: " second" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "call", function: { name: "read", arguments: '{"file":"a"}' } },
        ],
        metadata: { finishReason: "tool_use" },
        usage: { promptTokens: 3, completionTokens: 4 },
      },
    ]);
    expect(messages.filter((m) => "usage" in m)).toHaveLength(1);
  });

  test("plain nonstream output includes every visible block only", async () => {
    const provider = create();
    provider.fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(answer)));
    const result = await provider["_complete"](
      "Question",
      new AbortController().signal,
      {
        model,
        stream: false,
      },
    );
    expect(result).toBe("First second");
  });

  test("message_stop cannot invent a reason or missing output count", async () => {
    const response = eventResponse([
      {
        type: "message_start",
        message: { usage: { input_tokens: 5, output_tokens: 1 } },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "partial" },
      },
      { type: "message_stop" },
    ]);
    const chunks = [];
    for await (const item of create().handleResponse(response, true))
      chunks.push(item);
    expect(chunks).toEqual([{ role: "assistant", content: "partial" }]);
  });

  test("keeps latest cumulative usage, preserves zero counts and ignores null cache updates", async () => {
    const response = eventResponse([
      {
        type: "message_start",
        message: { usage: { input_tokens: 7, cache_read_input_tokens: 5 } },
      },
      { type: "message_delta", delta: {}, usage: { output_tokens: 2 } },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: {
          input_tokens: 0,
          output_tokens: 3,
          cache_read_input_tokens: null,
        },
      },
      { type: "message_stop" },
    ]);
    const message = (await create().handleResponse(response, true).next())
      .value;
    expect(message).toMatchObject({
      metadata: { finishReason: "end_turn" },
      usage: {
        promptTokens: 0,
        completionTokens: 3,
        promptTokensDetails: { cachedTokens: 5 },
      },
    });
  });

  test("emits empty tool input only on block closure and never duplicates deltas", async () => {
    const response = eventResponse([
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: "a", name: "first", input: {} },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "tool_use", id: "b", name: "second", input: {} },
      },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: '{"key":' },
      },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: "1}" },
      },
      { type: "content_block_stop", index: 1 },
      { type: "message_stop" },
    ]);
    const chunks = [];
    for await (const item of create().handleResponse(response, true))
      chunks.push(item);
    expect(chunks).toMatchObject([
      {
        toolCalls: [{ id: "a", function: { name: "first", arguments: "{}" } }],
      },
      {
        toolCalls: [
          { id: "b", function: { name: "second", arguments: '{"key":' } },
        ],
      },
      {
        toolCalls: [{ id: "b", function: { name: "second", arguments: "1}" } }],
      },
    ]);
  });

  test("an error following text cannot be converted to terminal success", async () => {
    const response = eventResponse([
      {
        type: "content_block_delta",
        delta: { type: "text_delta", text: "partial" },
      },
      { type: "error", error: { message: "provider error" } },
    ]);
    const stream = create().handleResponse(response, true);
    expect((await stream.next()).value).toMatchObject({ content: "partial" });
    await expect(stream.next()).rejects.toThrow("provider reported a failure");
  });
});

interface LlmTestCase {
  llm: ILLM;
  methodToTest: keyof ILLM;
  params: any[];
  expectedRequest: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: Record<string, any>;
  };
  mockResponse?: any;
  mockStream?: any[];
}

function createMockStream(mockStream: any[]) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of mockStream) {
        controller.enqueue(
          encoder.encode(
            `data: ${
              typeof chunk === "string" ? chunk : JSON.stringify(chunk)
            }\n\n`,
          ),
        );
      }
      controller.close();
    },
  });
}

function setupMockFetch(mockResponse?: any, mockStream?: any[]) {
  const mockFetch = vi.fn();

  if (mockStream) {
    const stream = createMockStream(mockStream);
    mockFetch.mockResolvedValue(
      new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );
  } else {
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify(mockResponse), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  }

  return mockFetch;
}

function setupReadableStreamPolyfill() {
  // This can be removed if https://github.com/nodejs/undici/issues/2888 is resolved
  // @ts-ignore
  const originalFrom = ReadableStream.from;
  // @ts-ignore
  ReadableStream.from = (body) => {
    if (body?.source) {
      return body;
    }
    return originalFrom(body);
  };
}

async function executeLlmMethod(
  llm: ILLM,
  methodToTest: keyof ILLM,
  params: any[],
) {
  if (typeof (llm as any)[methodToTest] !== "function") {
    throw new Error(
      `Method ${String(methodToTest)} does not exist on the LLM instance.`,
    );
  }

  const result = await (llm as any)[methodToTest](...params);
  if (result?.next) {
    for await (const _ of result) {
    }
  }
}

function assertFetchCall(mockFetch: any, expectedRequest: any) {
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, options] = mockFetch.mock.calls[0];

  expect(url.toString()).toBe(expectedRequest.url);
  expect(options.method).toBe(expectedRequest.method);

  if (expectedRequest.headers) {
    expect(options.headers).toEqual(
      expect.objectContaining(expectedRequest.headers),
    );
  }

  if (expectedRequest.body) {
    const actualBody = JSON.parse(options.body as string);
    expect(actualBody).toEqual(expectedRequest.body);
  }
}

async function runLlmTest(testCase: LlmTestCase) {
  const {
    llm,
    methodToTest,
    params,
    expectedRequest,
    mockResponse,
    mockStream,
  } = testCase;

  const mockFetch = setupMockFetch(mockResponse, mockStream);
  setupReadableStreamPolyfill();

  (llm as any).fetch = mockFetch;

  await executeLlmMethod(llm, methodToTest, params);
  assertFetchCall(mockFetch, expectedRequest);
}

describe("Anthropic", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("preserves stop reason and usage for nonstream output", async () => {
    const anthropic = new Anthropic({
      apiKey: "test-api-key",
      model: "claude-sonnet-4-5",
    });
    const response = new Response(
      JSON.stringify({
        content: [{ type: "text", text: "Partial plan" }],
        stop_reason: "max_tokens",
        usage: {
          input_tokens: 11,
          output_tokens: 17,
          cache_read_input_tokens: 2,
          cache_creation_input_tokens: 3,
        },
      }),
    );
    const messages = [];
    for await (const message of (anthropic as any).handleResponse(
      response,
      false,
    )) {
      messages.push(message);
    }
    expect(messages).toEqual([
      expect.objectContaining({
        role: "assistant",
        content: "Partial plan",
        metadata: { finishReason: "max_tokens" },
        usage: {
          promptTokens: 11,
          completionTokens: 17,
          promptTokensDetails: { cachedTokens: 2, cacheWriteTokens: 3 },
        },
      }),
    ]);
  });

  test.each(["end_turn", "max_tokens", "refusal"])(
    "preserves %s and cumulative usage in the final streaming message",
    async (stopReason) => {
      const anthropic = new Anthropic({
        apiKey: "test-api-key",
        model: "claude-sonnet-4-5",
      });
      const events = [
        {
          type: "message_start",
          message: { usage: { input_tokens: 11, cache_read_input_tokens: 2 } },
        },
        {
          type: "content_block_delta",
          delta: { type: "text_delta", text: "Partial plan" },
        },
        {
          type: "message_delta",
          delta: { stop_reason: stopReason },
          usage: { output_tokens: 17 },
        },
        { type: "message_stop" },
      ];
      const response = new Response(
        events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
      );
      const messages = [];
      for await (const message of (anthropic as any).handleResponse(
        response,
        true,
      )) {
        messages.push(message);
      }
      expect(messages.at(-1)).toMatchObject({
        role: "assistant",
        content: "",
        metadata: { finishReason: stopReason },
        usage: {
          promptTokens: 11,
          completionTokens: 17,
          promptTokensDetails: { cachedTokens: 2 },
        },
      });
    },
  );

  test("streamChat should send a valid request", async () => {
    const anthropic = new Anthropic({
      apiKey: "test-api-key",
      model: "claude-sonnet-4-5",
      apiBase: "https://api.anthropic.com/v1/",
    });

    await runLlmTest({
      llm: anthropic,
      methodToTest: "streamChat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
      ],
      expectedRequest: {
        url: "https://api.anthropic.com/v1/messages",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "anthropic-version": "2023-06-01",
          "x-api-key": "test-api-key",
        },
        body: {
          model: "claude-sonnet-4-5",
          max_tokens: 8192,
          stream: true,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
          system: "",
        },
      },
      mockStream: [
        '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello! How can I help you today?"}}',
        '{"type": "content_block_stop"}',
      ],
    });
  });

  test("chat should send a valid request", async () => {
    const anthropic = new Anthropic({
      apiKey: "test-api-key",
      model: "claude-sonnet-4-5",
      apiBase: "https://api.anthropic.com/v1/",
    });

    await runLlmTest({
      llm: anthropic,
      methodToTest: "chat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
      ],
      expectedRequest: {
        url: "https://api.anthropic.com/v1/messages",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "anthropic-version": "2023-06-01",
          "x-api-key": "test-api-key",
        },
        body: {
          model: "claude-sonnet-4-5",
          max_tokens: 8192,
          stream: true,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: "hello" }],
            },
          ],
          system: "",
        },
      },
      mockStream: [
        '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello! How can I help you today?"}}',
        '{"type": "content_block_stop"}',
      ],
    });
  });

  test("streamComplete should send a valid request", async () => {
    const anthropic = new Anthropic({
      apiKey: "test-api-key",
      model: "claude-sonnet-4-5",
      apiBase: "https://api.anthropic.com/v1/",
    });

    await runLlmTest({
      llm: anthropic,
      methodToTest: "streamComplete",
      params: ["Complete this: Hello", new AbortController().signal],
      expectedRequest: {
        url: "https://api.anthropic.com/v1/messages",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "anthropic-version": "2023-06-01",
          "x-api-key": "test-api-key",
        },
        body: {
          model: "claude-sonnet-4-5",
          max_tokens: 8192,
          stream: true,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: "Complete this: Hello" }],
            },
          ],
          system: "",
        },
      },
      mockStream: [
        '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": " world!"}}',
        '{"type": "content_block_stop"}',
      ],
    });
  });

  test("complete should send a valid request", async () => {
    const anthropic = new Anthropic({
      apiKey: "test-api-key",
      model: "claude-sonnet-4-5",
      apiBase: "https://api.anthropic.com/v1/",
    });

    await runLlmTest({
      llm: anthropic,
      methodToTest: "complete",
      params: ["Complete this: Hello", new AbortController().signal],
      expectedRequest: {
        url: "https://api.anthropic.com/v1/messages",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "anthropic-version": "2023-06-01",
          "x-api-key": "test-api-key",
        },
        body: {
          model: "claude-sonnet-4-5",
          max_tokens: 8192,
          stream: true,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: "Complete this: Hello" }],
            },
          ],
          system: "",
        },
      },
      mockStream: [
        '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": " world!"}}',
        '{"type": "content_block_stop"}',
      ],
    });
  });

  describe("Different configurations", () => {
    test("should handle system message", async () => {
      const anthropic = new Anthropic({
        apiKey: "test-api-key",
        model: "claude-sonnet-4-5",
        apiBase: "https://api.anthropic.com/v1/",
      });

      await runLlmTest({
        llm: anthropic,
        methodToTest: "streamChat",
        params: [
          [
            { role: "system", content: "You are a helpful assistant." },
            { role: "user", content: "Hello!" },
          ],
          new AbortController().signal,
        ],
        expectedRequest: {
          url: "https://api.anthropic.com/v1/messages",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "anthropic-version": "2023-06-01",
            "x-api-key": "test-api-key",
          },
          body: {
            model: "claude-sonnet-4-5",
            max_tokens: 8192,
            stream: true,
            messages: [
              {
                role: "user",
                content: [{ type: "text", text: "Hello!" }],
              },
            ],
            system: "You are a helpful assistant.",
          },
        },
        mockStream: [
          '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello! How can I help you today?"}}',
          '{"type": "content_block_stop"}',
        ],
      });
    });

    test("should handle tool calls", async () => {
      const anthropic = new Anthropic({
        apiKey: "test-api-key",
        model: "claude-sonnet-4-5",
        apiBase: "https://api.anthropic.com/v1/",
      });

      const tools = [
        {
          type: "function" as const,
          function: {
            name: "get_weather",
            description: "Get the current weather",
            parameters: {
              type: "object",
              properties: {
                location: { type: "string" },
              },
              required: ["location"],
            },
          },
        },
      ];

      await runLlmTest({
        llm: anthropic,
        methodToTest: "streamChat",
        params: [
          [{ role: "user", content: "What's the weather in New York?" }],
          new AbortController().signal,
          { tools },
        ],
        expectedRequest: {
          url: "https://api.anthropic.com/v1/messages",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "anthropic-version": "2023-06-01",
            "x-api-key": "test-api-key",
          },
          body: {
            model: "claude-sonnet-4-5",
            max_tokens: 8192,
            stream: true,
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: "What's the weather in New York?" },
                ],
              },
            ],
            tools: [
              {
                name: "get_weather",
                description: "Get the current weather",
                input_schema: {
                  type: "object",
                  properties: {
                    location: { type: "string" },
                  },
                  required: ["location"],
                },
              },
            ],
            system: "",
          },
        },
        mockStream: [
          '{"type": "content_block_start", "content_block": {"type": "tool_use", "id": "toolu_123", "name": "get_weather"}}',
          '{"type": "content_block_delta", "delta": {"type": "input_json_delta", "partial_json": "{\\"location\\": \\"New York\\""}}',
          '{"type": "content_block_stop"}',
        ],
      });
    });

    test("should handle custom max tokens", async () => {
      const anthropic = new Anthropic({
        apiKey: "test-api-key",
        model: "claude-sonnet-4-5",
        apiBase: "https://api.anthropic.com/v1/",
      });

      await runLlmTest({
        llm: anthropic,
        methodToTest: "streamChat",
        params: [
          [{ role: "user", content: "hello" }],
          new AbortController().signal,
          { maxTokens: 1000 },
        ],
        expectedRequest: {
          url: "https://api.anthropic.com/v1/messages",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "anthropic-version": "2023-06-01",
            "x-api-key": "test-api-key",
          },
          body: {
            model: "claude-sonnet-4-5",
            max_tokens: 1000,
            stream: true,
            messages: [
              {
                role: "user",
                content: [{ type: "text", text: "hello" }],
              },
            ],
            system: "",
          },
        },
        mockStream: [
          '{"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello!"}}',
          '{"type": "content_block_stop"}',
        ],
      });
    });
  });

  describe("Error handling", () => {
    test("should throw error when API key is missing", async () => {
      const anthropic = new Anthropic({
        apiKey: "",
        model: "claude-sonnet-4-5",
        apiBase: "https://api.anthropic.com/v1/",
      });

      await expect(
        runLlmTest({
          llm: anthropic,
          methodToTest: "streamChat",
          params: [
            [{ role: "user", content: "hello" }],
            new AbortController().signal,
          ],
          expectedRequest: {
            url: "https://api.anthropic.com/v1/messages",
            method: "POST",
          },
        }),
      ).rejects.toThrow(
        "Request not sent. You have an Anthropic model configured in your config.json, but the API key is not set.",
      );
    });
  });
});
