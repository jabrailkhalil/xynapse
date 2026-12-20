import { afterEach, describe, expect, test, vi } from "vitest";
import { ILLM } from "../../index.js";
import OpenAI from "./OpenAI.js";

describe("native OpenAI chat conversions", () => {
  const options = { model: "gpt-4", stream: false };
  const signal = new AbortController().signal;
  const usage = { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 };

  test("native and adapter paths share model options for the same chat request", () => {
    const model = new OpenAI({ apiKey: "test-api-key", model: "o1" });
    const settings = { model: "o1", stop: ["1", "2", "3", "4", "5"] };
    const native = model["_convertArgs"]({ ...settings, maxTokens: 7 }, [
      { role: "system", content: "Instruction" },
    ]);
    const adapter = model["modifyChatBody"]({
      ...settings,
      max_tokens: 7,
      messages: [{ role: "system", content: "Instruction" }],
    });
    for (const body of [native, adapter]) {
      expect(body).toMatchObject({
        stream: false,
        max_completion_tokens: 7,
        stop: ["1", "2", "3", "4"],
        messages: [{ role: "developer", content: "Instruction" }],
      });
      expect(body.max_tokens).toBeUndefined();
    }
  });

  function modelWithResponse(body: unknown) {
    const model = new OpenAI({ apiKey: "test-api-key", model: options.model });
    model.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(typeof body === "string" ? body : JSON.stringify(body)),
      );
    return model;
  }

  test("preserves reasoning, text, length and usage in a nonstream chat response", async () => {
    const model = modelWithResponse({
      choices: [
        {
          message: {
            role: "assistant",
            reasoning_content: "analysis",
            content: "partial",
          },
          finish_reason: "length",
        },
      ],
      usage,
    });
    const output = [];
    for await (const item of model["_streamChat"]([], signal, options))
      output.push(item);
    expect(output).toMatchObject([
      { role: "thinking", content: "analysis" },
      {
        role: "assistant",
        content: "partial",
        metadata: { finishReason: "length" },
        usage: { promptTokens: 3, completionTokens: 5 },
      },
    ]);
  });

  test("retains a refusal and a structured tool call", async () => {
    const refusal = modelWithResponse({
      choices: [
        {
          message: { role: "assistant", refusal: "declined" },
          finish_reason: "stop",
        },
      ],
    });
    expect(
      (await refusal["_streamChat"]([], signal, options).next()).value,
    ).toMatchObject({
      content: "declined",
      metadata: { finishReason: "refusal" },
    });
    const call = {
      id: "call-1",
      type: "function",
      function: { name: "read", arguments: "{}" },
    };
    const tool = modelWithResponse({
      choices: [
        {
          message: { role: "assistant", tool_calls: [call] },
          finish_reason: "tool_calls",
        },
      ],
    });
    expect(
      (await tool["_streamChat"]([], signal, options).next()).value,
    ).toMatchObject({
      content: "",
      metadata: { finishReason: "tool_calls" },
      toolCalls: [call],
    });
  });

  test("a missing finish reason remains unconfirmed", async () => {
    const model = modelWithResponse({
      choices: [{ message: { role: "assistant", content: "draft" } }],
    });
    const message = (await model["_streamChat"]([], signal, options).next())
      .value;
    expect(message?.metadata?.finishReason).toBeUndefined();
  });

  test("plain nonstream output excludes reasoning", async () => {
    const model = modelWithResponse({
      choices: [
        {
          message: { reasoning: "analysis", content: "answer" },
          finish_reason: "stop",
        },
      ],
    });
    expect(await model["_complete"]("Question", signal, options)).toBe(
      "answer",
    );
  });

  test("a pre-cancelled call never starts its transport", async () => {
    const model = modelWithResponse({});
    const controller = new AbortController();
    controller.abort();
    await expect(
      model["_streamChat"]([], controller.signal, options).next(),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(model.fetch).not.toHaveBeenCalled();
  });

  test("rejects malformed, failed and cancelled nonstream Responses", async () => {
    for (const body of [
      "{malformed",
      {},
      { status: "failed" },
      { status: "cancelled" },
    ]) {
      const model = modelWithResponse(body);
      await expect(
        model["_responses"]([], signal, { model: "o1" }),
      ).rejects.toThrow();
    }
  });

  test("SSE error finish reasons fail and never become a valid string", async () => {
    const model = modelWithResponse(
      'data: {"choices":[{"delta":{"content":"draft"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"error"}]}\n\n',
    );
    await expect(
      model["_complete"]("Question", signal, { ...options, stream: true }),
    ).rejects.toThrow("failed completion");
  });
});

describe("OpenAI adapter chat", () => {
  test.each([true, false])(
    "preserves mixed reasoning, text and tools with stream=%s",
    async (stream) => {
      const model = new OpenAI({ apiKey: "test-api-key", model: "gpt-4" });
      const calls = [
        {
          id: "call",
          type: "function",
          function: { name: "read", arguments: "{}" },
        },
      ];
      const message = {
        role: "assistant",
        content: "Checking.",
        reasoning_content: "analysis",
        tool_calls: calls,
      };
      const usage = { prompt_tokens: 7, completion_tokens: 9 };
      const finish_reason = "tool_calls";
      (model as any).openaiAdapter = {
        async *chatCompletionStream() {
          yield { choices: [{ delta: message, finish_reason }], usage };
        },
        async chatCompletionNonStream() {
          return { choices: [{ message, finish_reason }], usage };
        },
      };
      vi.spyOn(model as any, "_logEnd").mockReturnValue("success");
      const prompt = [{ role: "user" as const, content: "Question" }];
      const signal = new AbortController().signal;
      const output = [];
      for await (const item of model.streamChat(prompt, signal, { stream }))
        output.push(item);
      expect(output).toMatchObject([
        { role: "thinking", content: "analysis" },
        {
          role: "assistant",
          content: "Checking.",
          toolCalls: calls,
          metadata: { finishReason: "tool_calls" },
          usage: { promptTokens: 7, completionTokens: 9 },
        },
      ]);
      expect((await model.chat(prompt, signal, { stream })).content).toBe(
        "Checking.",
      );
    },
  );
});

describe("OpenAI Responses terminal events", () => {
  function modelWithEvents(events: object[]) {
    const model = new OpenAI({ apiKey: "test-api-key", model: "gpt-5" });
    (model as any).fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
        ),
      );
    return model;
  }

  const text = { type: "response.output_text.delta", delta: "Partial plan" };
  const usage = { input_tokens: 4, output_tokens: 9, total_tokens: 13 };

  test("delivers final status and usage through streamChat without duplicate text", async () => {
    const model = modelWithEvents([
      text,
      {
        type: "response.completed",
        response: { status: "completed", output: [], usage },
      },
    ]);
    const messages = [];
    for await (const message of model.streamChat(
      [{ role: "user", content: "Plan a change" }],
      new AbortController().signal,
    ))
      messages.push(message);
    expect(messages).toEqual([
      expect.objectContaining({ content: "Partial plan" }),
      expect.objectContaining({
        content: "",
        metadata: expect.objectContaining({ finishReason: "stop" }),
        usage: expect.objectContaining({
          promptTokens: 4,
          completionTokens: 9,
        }),
      }),
    ]);
  });

  test.each([
    [
      {
        type: "response.failed",
        response: {
          status: "failed",
          output: [],
          usage,
          error: { message: "Provider failed" },
        },
      },
      "Provider failed",
    ],
    [{ type: "error", message: "Transport failed" }, "Transport failed"],
  ])(
    "does not swallow failure after text was streamed",
    async (terminal, error) => {
      const model = modelWithEvents([text, terminal]);
      const stream = (model as any)._streamResponses(
        [],
        new AbortController().signal,
        { model: "gpt-5" },
      );
      expect((await stream.next()).value.content).toBe("Partial plan");
      await expect(
        (async () => {
          for await (const _ of stream) {
            /* consume terminal metadata */
          }
        })(),
      ).rejects.toThrow(error);
    },
  );

  test("rejects a stream that closes before the terminal event", async () => {
    const model = modelWithEvents([text]);
    const stream = (model as any)._streamResponses(
      [],
      new AbortController().signal,
      { model: "gpt-5" },
    );
    expect((await stream.next()).value.content).toBe("Partial plan");
    await expect(stream.next()).rejects.toThrow("before a terminal event");
  });

  test("unpacks nonstream Responses items and retains terminal metadata", async () => {
    const model = new OpenAI({ apiKey: "test-api-key", model: "o1" });
    (model as any).fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          usage,
          output: [
            {
              type: "message",
              id: "message-1",
              content: [{ type: "output_text", text: "Partial plan" }],
            },
          ],
        }),
      ),
    );
    const messages = [];
    for await (const message of model.streamChat(
      [{ role: "user", content: "Plan a change" }],
      new AbortController().signal,
    ))
      messages.push(message);
    expect(messages).toEqual([
      expect.objectContaining({ role: "assistant", content: "Partial plan" }),
      expect.objectContaining({
        content: "",
        metadata: expect.objectContaining({ finishReason: "length" }),
        usage: expect.objectContaining({
          promptTokens: 4,
          completionTokens: 9,
        }),
      }),
    ]);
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

  // Disable OpenAI adapter to use our custom fetch mock
  (llm as any).useOpenAIAdapterFor = [];

  await executeLlmMethod(llm, methodToTest, params);
  assertFetchCall(mockFetch, expectedRequest);
}

describe("OpenAI", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("streamChat should send a valid request", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "streamChat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
      ],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "hello" }],
          stream: true,
          max_tokens: 2048,
        },
      },
      mockStream: [
        { choices: [{ delta: { content: "Hello" } }] },
        { choices: [{ delta: { content: " world" } }] },
      ],
    });
  });

  test("chat should send a valid request", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "chat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
      ],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "hello" }],
          stream: true,
          max_tokens: 2048,
        },
      },
      mockStream: [
        { choices: [{ delta: { content: "Hello" } }] },
        { choices: [{ delta: { content: " world" } }] },
      ],
    });
  });

  test("streamComplete should send a valid request", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "streamComplete",
      params: ["Hello", new AbortController().signal],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "Hello" }],
          stream: true,
          max_tokens: 2048,
        },
      },
      mockStream: [
        { choices: [{ delta: { content: "Hello" } }] },
        { choices: [{ delta: { content: " world" } }] },
      ],
    });
  });

  test("complete should send a valid request", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "complete",
      params: ["Hello", new AbortController().signal],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "Hello" }],
          stream: true,
          max_tokens: 2048,
        },
      },
      mockStream: [
        { choices: [{ delta: { content: "Hello" } }] },
        { choices: [{ delta: { content: " world" } }] },
      ],
    });
  });

  test("should handle O1 models correctly", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "o3-mini",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "chat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
        { maxTokens: 100 },
      ],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "o3-mini",
          messages: [{ role: "user", content: "hello" }],
          stream: true,
          max_completion_tokens: 100,
        },
      },
      mockStream: [{ choices: [{ delta: { content: "Hello world" } }] }],
    });
  });

  test("should handle tools", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    const tools = [
      {
        type: "function" as const,
        function: {
          name: "test_function",
          description: "Test function",
          parameters: { type: "object", properties: {} },
        },
      },
    ];

    await runLlmTest({
      llm: openai,
      methodToTest: "chat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
        { tools },
      ],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "hello" }],
          stream: true,
          max_tokens: 2048,
          tools: [
            {
              type: "function",
              function: {
                name: "test_function",
                description: "Test function",
                parameters: { type: "object", properties: {} },
              },
            },
          ],
        },
      },
      mockStream: [{ choices: [{ delta: { content: "I'll help you" } }] }],
    });
  });

  test("should handle custom max tokens", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "gpt-4",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "chat",
      params: [
        [{ role: "user", content: "hello" }],
        new AbortController().signal,
        { maxTokens: 500 },
      ],
      expectedRequest: {
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-api-key",
          "api-key": "test-api-key",
        },
        body: {
          model: "gpt-4",
          messages: [{ role: "user", content: "hello" }],
          stream: true,
          max_tokens: 500,
        },
      },
      mockStream: [{ choices: [{ delta: { content: "Hello" } }] }],
    });
  });

  test("should handle embeddings", async () => {
    const openai = new OpenAI({
      apiKey: "test-api-key",
      model: "text-embedding-ada-002",
      apiBase: "https://api.openai.com/v1/",
    });

    await runLlmTest({
      llm: openai,
      methodToTest: "embed",
      params: [["Hello", "World"]],
      expectedRequest: {
        url: "https://api.openai.com/v1/embeddings",
        method: "POST",
        headers: {
          Authorization: "Bearer test-api-key",
          "Content-Type": "application/json",
          "api-key": "test-api-key",
        },
        body: {
          input: ["Hello", "World"],
          model: "text-embedding-ada-002",
        },
      },
      mockResponse: {
        data: [{ embedding: [0.1, 0.2, 0.3] }, { embedding: [0.4, 0.5, 0.6] }],
      },
    });
  });
});
