import { afterEach, describe, expect, test, vi } from "vitest";
import { Readable } from "node:stream";
import { AssistantChatMessage, ChatMessage, Tool } from "../../index.js";
import YandexGpt from "./YandexGpt.js";

const ACTIVE_MODELS = [
  "yandexgpt-5-pro",
  "yandexgpt-5.1",
  "yandexgpt-5-lite",
  "aliceai-llm",
  "aliceai-llm-flash",
  "deepseek-v4-flash",
  "qwen3-235b-a22b-fp8",
  "qwen3.6-35b-a3b",
  "gpt-oss-120b",
  "gpt-oss-20b",
] as const;

const TEST_TOOL: Tool = {
  type: "function",
  displayTitle: "Read file",
  wouldLikeTo: "read a file",
  isCurrently: "reading a file",
  hasAlready: "read a file",
  readonly: true,
  group: "File",
  function: {
    name: "read_file",
    description: "Read a workspace file",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
};

function sseResponse(chunks: unknown[], status = 200): Response {
  const lines = [
    ...chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`),
    "data: [DONE]\n\n",
  ].map((line) => Buffer.from(line, "utf8"));
  return {
    ok: status >= 200 && status < 300,
    status,
    body: Readable.from(lines),
    text: async () => "",
    headers: new Headers({ "Content-Type": "text/event-stream" }),
  } as unknown as Response;
}

function completionChunk(delta: Record<string, unknown>) {
  return {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 1,
    model: "test",
    choices: [{ index: 0, delta, finish_reason: null }],
  };
}

function createLlm(model = "yandexgpt-5-pro", overrides = {}) {
  return new YandexGpt({
    model,
    apiKey: "test-api-key",
    folderId: "test-folder",
    ...overrides,
  } as any);
}

async function collect(
  llm: YandexGpt,
  messages: ChatMessage[] = [{ role: "user", content: "Hello" }],
  options: Record<string, unknown> = {},
) {
  const result: ChatMessage[] = [];
  for await (const chunk of (llm as any)._streamChat(
    messages,
    new AbortController().signal,
    options,
  )) {
    result.push(chunk);
  }
  return result;
}

function mockSuccessfulFetch(llm: YandexGpt) {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(sseResponse([completionChunk({ content: "OK" })]));
  (llm as any).fetch = fetchMock;
  return fetchMock;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete process.env.XYNAPSE_TEST_YANDEX_KEY;
  delete process.env.XYNAPSE_TEST_YANDEX_FOLDER;
});

describe("YandexGpt request scope", () => {
  test("keeps the host folder for a short model ID without copying it into the request body", async () => {
    vi.stubEnv("YANDEX_API_KEY", "host-selected");
    vi.stubEnv("YANDEX_FOLDER_ID", "unrelated");
    const model = createLlm("qwen3", {
      apiKey: "$YANDEX_API_KEY",
      folderId: undefined,
      requestOptions: {
        proxy: "http://synthetic:proxy-password@proxy.invalid:8080",
        headers: { "User-Agent": "Xynapse", "X-Custom": "marker" },
        extraBodyProperties: { folderId: "selected" },
      },
    });
    expect(model.folderId).toBe("selected");
    expect(model.requestOptions?.extraBodyProperties).not.toHaveProperty(
      "folderId",
    );
    const request = mockSuccessfulFetch(model);
    await collect(model);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://ai.api.cloud.yandex.net/v1/chat/completions");
    expect(init).toMatchObject({
      redirect: "error",
      headers: {
        Authorization: "Api-Key host-selected",
        "x-folder-id": "selected",
      },
    });
    const body = JSON.parse(init.body);
    expect(body.model).toBe("gpt://selected/qwen3/latest");
    expect(body).not.toHaveProperty("folderId");
    expect(init.body).not.toContain("host-selected");
    expect(model.apiKey).toBe("$YANDEX_API_KEY");
  });

  test.each([
    "AUTHORIZATION",
    "X-API-Key",
    "X-Folder-ID",
    "X-project",
    "Proxy-Authorization",
    "Host",
    "verifySsl",
  ])(
    "rejects a conflicting %s before starting a model request",
    async (key) => {
      const requestOptions =
        key === "verifySsl"
          ? { verifySsl: false }
          : { headers: { [key]: "private-header" } };
      const model = createLlm(undefined, { requestOptions });
      const request = mockSuccessfulFetch(model);
      await expect(collect(model)).rejects.toThrow(
        "Check Yandex Cloud requestOptions",
      );
      expect(request).not.toHaveBeenCalled();
    },
  );

  test("allows an explicit endpoint and host key reference but never follows a redirect", async () => {
    vi.stubEnv("YANDEX_API_KEY", "host-selected");
    const model = createLlm(undefined, {
      apiKey: "$YANDEX_API_KEY",
      apiBase: "http://127.0.0.1:1234/v1",
    });
    const request = vi.spyOn(model, "fetch").mockResolvedValue(
      new Response("private-header", {
        status: 307,
        headers: { Location: "https://previous.invalid" },
      }),
    );
    await expect(collect(model)).rejects.toThrow("HTTP 307");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "http://127.0.0.1:1234/v1/chat/completions",
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({
          Authorization: "Api-Key host-selected",
        }),
      }),
    );
  });

  test.each([
    { folderId: "other" },
    {
      folderId: undefined,
      requestOptions: { extraBodyProperties: { folderId: "other" } },
    },
    { folderId: undefined, extraBodyProperties: { folderId: "other" } },
    { folderId: undefined, apiKey: "test-key:other" },
    { folderId: "scope", apiKey: "test-key:other" },
  ])(
    "rejects a conflicting explicit folder before transport",
    async (options) => {
      const model = createLlm("gpt://scope/yandexgpt/latest", options);
      const request = mockSuccessfulFetch(model);
      await expect(collect(model)).rejects.toThrow(
        "does not match the model URI",
      );
      expect(request).not.toHaveBeenCalled();
    },
  );

  test.each(["gpt://scope/yandexgpt/latest", "gpt://scope/yandexgpt-5.1"])(
    "preserves %s and derives its folder ahead of an ambient folder",
    async (uri) => {
      vi.stubEnv("YANDEX_FOLDER_ID", "ambient-folder");
      const model = createLlm(uri, {
        folderId: undefined,
      });
      const request = mockSuccessfulFetch(model);
      await collect(model);
      const [, init] = request.mock.calls[0];
      expect(init.headers["x-folder-id"]).toBe("scope");
      expect(JSON.parse(init.body).model).toBe(uri);
    },
  );

  test.each([
    "gpt:///model",
    "gpt://scope",
    "gpt://scope/",
    "gpt://scope//bad",
  ])("rejects a malformed URI %s before transport", async (uri) => {
    const model = createLlm(uri);
    const request = mockSuccessfulFetch(model);
    await expect(collect(model)).rejects.toThrow("model URI is invalid");
    expect(request).not.toHaveBeenCalled();
  });

  test("supports an implicit key with :FOLDER at the canonical endpoint", async () => {
    vi.stubEnv("YANDEX_API_KEY", "ambient-test-key");
    const model = createLlm("yandexgpt/rc", {
      apiBase: "https://AI.API.CLOUD.YANDEX.NET:443/v1/",
      apiKey: ":scope",
      folderId: undefined,
    });
    const request = mockSuccessfulFetch(model);
    await collect(model);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://ai.api.cloud.yandex.net/v1/chat/completions");
    expect(init.redirect).toBe("error");
    expect(init.headers.Authorization).toBe("Api-Key ambient-test-key");
    expect(init.headers["x-folder-id"]).toBe("scope");
    expect(JSON.parse(init.body).model).toBe("gpt://scope/yandexgpt/rc");
  });

  test.each([
    "https://custom.invalid/v1",
    "https://ai.api.cloud.yandex.net.custom.invalid/v1",
    "http://ai.api.cloud.yandex.net/v1",
    "https://ai.api.cloud.yandex.net:444/v1",
    "https://ai.api.cloud.yandex.net/proxy",
  ])("never uses the ambient key at %s", async (apiBase) => {
    vi.stubEnv("YANDEX_API_KEY", "ambient-test-key");
    const model = createLlm(undefined, { apiBase, apiKey: "" });
    const request = mockSuccessfulFetch(model);
    await expect(collect(model)).rejects.toThrow("custom endpoint");
    expect(request).not.toHaveBeenCalled();
  });

  test("checks the current endpoint when the profile was edited", async () => {
    vi.stubEnv("YANDEX_API_KEY", "ambient-test-key");
    const model = createLlm(undefined, { apiKey: "" });
    const request = mockSuccessfulFetch(model);
    model.apiBase = "https://custom.invalid/v1";
    await expect(collect(model)).rejects.toThrow("custom endpoint");
    expect(request).not.toHaveBeenCalled();
  });

  test.each([
    "explicit-test-key",
    "$XYNAPSE_TEST_YANDEX_KEY",
    "${XYNAPSE_TEST_YANDEX_KEY}",
  ])(
    "allows an explicitly selected key or reference for a custom endpoint",
    async (apiKey) => {
      vi.stubEnv("YANDEX_API_KEY", "ambient-test-key");
      vi.stubEnv("XYNAPSE_TEST_YANDEX_KEY", "explicit-test-key");
      const model = createLlm(undefined, {
        apiBase: "https://custom.invalid/v1",
        apiKey,
      });
      const request = mockSuccessfulFetch(model);
      await collect(model);
      expect(request.mock.calls[0][1].headers.Authorization).toBe(
        "Api-Key explicit-test-key",
      );
    },
  );

  test("an unresolved reference never falls back to another credential", async () => {
    vi.stubEnv("YANDEX_API_KEY", "ambient-test-key");
    vi.stubEnv("XYNAPSE_TEST_YANDEX_KEY", "");
    const model = createLlm(undefined, { apiKey: "$XYNAPSE_TEST_YANDEX_KEY" });
    const request = mockSuccessfulFetch(model);
    await expect(collect(model)).rejects.toThrow("API key is missing");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("YandexGpt OpenAI-compatible transport", () => {
  test("does not mutate shared request options when removing the folder ID", () => {
    const extraBodyProperties = Object.freeze({
      folderId: "scope",
      mode: "test",
    });
    const model = createLlm(undefined, {
      folderId: undefined,
      requestOptions: { extraBodyProperties },
    });
    expect(extraBodyProperties.folderId).toBe("scope");
    expect(model.requestOptions?.extraBodyProperties).toEqual({ mode: "test" });
  });

  test("plain completions exclude reasoning and metadata-only events", async () => {
    const model = createLlm();
    model.fetch = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          completionChunk({ reasoning_content: "analysis" }),
          completionChunk({ content: "Visible" }),
          { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
          { choices: [], usage: { prompt_tokens: 7, completion_tokens: 9 } },
        ]),
      );
    const result = await model["_complete"](
      "Question",
      new AbortController().signal,
      {
        model: model.model,
      },
    );
    expect(result).toBe("Visible");
  });

  test("cancelling while a packet is buffered suppresses subsequent events", async () => {
    const model = createLlm();
    model.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'data: {"choices":[{"delta":{"content":"first"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        ),
      );
    const controller = new AbortController();
    const stream = model["_streamChat"]([], controller.signal, {
      model: model.model,
    });
    expect((await stream.next()).value).toMatchObject({ content: "first" });
    controller.abort();
    await expect(stream.next()).rejects.toMatchObject({ name: "AbortError" });
  });

  test("rejects a failed completion even after receiving partial text", async () => {
    const model = createLlm();
    model.fetch = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          completionChunk({ content: "partial" }),
          { choices: [{ delta: {}, finish_reason: "error" }] },
        ]),
      );
    await expect(collect(model)).rejects.toThrow("failed completion");
  });

  test.each(["stop", "length", "content_filter"])(
    "preserves a terminal %s on an empty delta, even before a usage-only chunk",
    async (finish_reason) => {
      const llm = createLlm();
      const end = {
        ...completionChunk({}),
        choices: [{ index: 0, delta: {}, finish_reason }],
      };
      (llm as any).fetch = vi.fn().mockResolvedValue(
        sseResponse([
          completionChunk({ content: "A" }),
          end,
          {
            ...end,
            choices: [],
            usage: {
              prompt_tokens: 39,
              completion_tokens: 2,
              total_tokens: 41,
            },
          },
        ]),
      );
      const chunks = await collect(llm);
      expect(chunks[0].content).toBe("A");
      expect(chunks[1].metadata?.finishReason).toBe(finish_reason);
      expect((chunks[2] as AssistantChatMessage).usage?.completionTokens).toBe(
        2,
      );
    },
  );

  test("does not infer a success from SSE closure alone", async () => {
    const llm = createLlm();
    (llm as any).fetch = vi
      .fn()
      .mockResolvedValue(sseResponse([completionChunk({ content: "A" })]));
    expect(
      (await collect(llm)).some((c) => c.metadata?.finishReason === "stop"),
    ).toBe(false);
  });

  test.each(ACTIVE_MODELS)(
    "normalizes active model %s to its canonical latest URI",
    async (model) => {
      const llm = createLlm(model);
      const fetchMock = mockSuccessfulFetch(llm);

      await collect(llm);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://ai.api.cloud.yandex.net/v1/chat/completions");
      const body = JSON.parse(init.body);
      expect(body.model).toBe(`gpt://test-folder/${model}/latest`);
      expect(body.stream).toBe(true);
    },
  );

  test.each(ACTIVE_MODELS)("passes tools to active model %s", async (model) => {
    const llm = createLlm(model);
    const fetchMock = mockSuccessfulFetch(llm);

    await collect(llm, undefined, {
      tools: [TEST_TOOL],
      toolChoice: { type: "function", function: { name: "read_file" } },
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "read_file",
          description: "Read a workspace file",
          parameters: TEST_TOOL.function.parameters,
        },
      },
    ]);
    expect(body.tool_choice.function.name).toBe("read_file");
  });

  test("preserves a full model URI", async () => {
    const llm = createLlm("gpt://another-folder/qwen3.6-35b-a3b/latest", {
      folderId: "",
    });
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe(
      "gpt://another-folder/qwen3.6-35b-a3b/latest",
    );
  });

  test("preserves an explicit model version", async () => {
    const llm = createLlm("yandexgpt/rc");
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe(
      "gpt://test-folder/yandexgpt/rc",
    );
  });

  test("sends API-key auth and folder scope without leaking credentials into body", async () => {
    const llm = createLlm();
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm);

    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Authorization).toBe("Api-Key test-api-key");
    expect(init.headers["x-folder-id"]).toBe("test-folder");
    expect(init.body).not.toContain("test-api-key");
  });

  test("resolves credential environment placeholders", async () => {
    process.env.XYNAPSE_TEST_YANDEX_KEY = "env-key";
    process.env.XYNAPSE_TEST_YANDEX_FOLDER = "env-folder";
    const llm = createLlm(undefined, {
      apiKey: "${XYNAPSE_TEST_YANDEX_KEY}",
      folderId: "$XYNAPSE_TEST_YANDEX_FOLDER",
    });
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      "Api-Key env-key",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toContain(
      "gpt://env-folder/",
    );
  });

  test("supports the historical API_KEY:FOLDER_ID format", async () => {
    const llm = createLlm(undefined, {
      apiKey: "bundled-key:bundled-folder",
      folderId: undefined,
    });
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      "Api-Key bundled-key",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toContain(
      "gpt://bundled-folder/",
    );
  });

  test("rejects a missing API key before making a request", async () => {
    const llm = createLlm(undefined, { apiKey: "" });
    const fetchMock = vi.fn();
    (llm as any).fetch = fetchMock;
    await expect(collect(llm)).rejects.toThrow("API key is missing");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("rejects a missing folder for a short model name", async () => {
    const llm = createLlm(undefined, { folderId: "" });
    const fetchMock = vi.fn();
    (llm as any).fetch = fetchMock;
    await expect(collect(llm)).rejects.toThrow("folder ID is missing");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("converts assistant tool calls and tool results", async () => {
    const llm = createLlm();
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm, [
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "call-1",
            type: "function",
            function: { name: "read_file", arguments: '{"path":"a.ts"}' },
          },
        ],
      },
      { role: "tool", toolCallId: "call-1", content: "source" },
    ]);

    const messages = JSON.parse(fetchMock.mock.calls[0][1].body).messages;
    expect(messages[0].tool_calls[0].function.name).toBe("read_file");
    expect(messages[1]).toEqual({
      role: "tool",
      tool_call_id: "call-1",
      content: "source",
    });
  });

  test("filters internal thinking messages from the request", async () => {
    const llm = createLlm();
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm, [
      { role: "thinking", content: "private chain" },
      { role: "user", content: "Question" },
    ] as ChatMessage[]);
    const messages = JSON.parse(fetchMock.mock.calls[0][1].body).messages;
    expect(messages).toEqual([{ role: "user", content: "Question" }]);
  });

  test("forwards completion controls", async () => {
    const llm = createLlm();
    const fetchMock = mockSuccessfulFetch(llm);
    await collect(llm, undefined, {
      maxTokens: 321,
      temperature: 0.15,
      topP: 0.8,
      stop: ["END"],
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      max_tokens: 321,
      temperature: 0.15,
      top_p: 0.8,
      stop: ["END"],
    });
  });

  test("parses text, reasoning and tool-call SSE deltas", async () => {
    const llm = createLlm();
    (llm as any).fetch = vi.fn().mockResolvedValue(
      sseResponse([
        completionChunk({ reasoning_content: "check" }),
        completionChunk({ content: "answer" }),
        completionChunk({
          tool_calls: [
            {
              index: 0,
              id: "call-1",
              type: "function",
              function: { name: "read_file", arguments: '{"path":"a"}' },
            },
          ],
        }),
      ]),
    );
    const chunks = await collect(llm);
    expect(chunks.map((chunk) => chunk.role)).toEqual([
      "thinking",
      "assistant",
      "assistant",
    ]);
    expect((chunks[2] as AssistantChatMessage).toolCalls?.[0].id).toBe(
      "call-1",
    );
  });

  test("throws a public HTTP error without echoing the response", async () => {
    const llm = createLlm();
    (llm as any).fetch = vi.fn().mockResolvedValue(
      new Response('{"error":{"message":"FAKE-KEY-IN-PROVIDER-ERROR"}}', {
        status: 400,
      }),
    );
    await expect(collect(llm)).rejects.toThrow(
      "Yandex Cloud API request failed (HTTP 400). Check provider access and try again.",
    );
  });
});
