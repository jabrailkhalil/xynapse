import { describe, it, expect, vi } from "vitest";
import { toAnthropicMessage, toOpenAiRequest } from "./bridgeProtocol";
import { handleXynapseEnvironmentBridgeRequest } from "./environmentBridge";

const profile = {
  apiKey: "test-private",
  baseUrl: "https://synthetic.invalid",
  folderId: "test",
  model: "test",
  modelUri: "gpt://test/model/latest",
  sourceLabel: "Synthetic",
};
const completion = {
  id: "msg_test",
  choices: [
    {
      message: {
        content: "Hello\nПривет",
        reasoning_content: "private",
        tool_calls: [
          {
            id: "a",
            function: { name: "read", arguments: '{"path":"file.txt"}' },
          },
        ],
      },
      finish_reason: "tool_calls",
    },
  ],
  usage: { prompt_tokens: 123, completion_tokens: 10 },
};

async function request(
  input: unknown,
  complete: (() => Promise<unknown>) | null = async () => completion,
  url = "/v1/messages",
) {
  const serialized = typeof input === "string" ? input : JSON.stringify(input);
  const req = {
    method: "POST",
    url,
    async *[Symbol.asyncIterator]() {
      const bytes = Buffer.from(serialized);
      for (const byte of bytes) yield Buffer.from([byte]);
    },
  };
  const response = {
    destroyed: false,
    status: 0,
    mime: "",
    text: "",
    ended: 0,
    writeHead(status: number, headers: Record<string, string>) {
      this.status = status;
      this.mime = headers["content-type"];
    },
    write(data: string) {
      this.text += data;
    },
    end(data?: string) {
      this.ended++;
      this.text += data ?? "";
    },
  };
  await handleXynapseEnvironmentBridgeRequest(
    req,
    response,
    profile,
    complete ?? undefined,
  );
  expect(response.ended).toBe(1);
  return response;
}

describe("in-memory environment bridge", () => {
  it("uses only the explicitly selected endpoint and refuses a redirected Yandex request", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("private-body", {
          status: 307,
          headers: { Location: "https://previous.invalid" },
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    try {
      const response = await request(
        { stream: false, messages: [{ role: "user", content: "test" }] },
        null,
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledWith(
        "https://synthetic.invalid/chat/completions",
        expect.objectContaining({
          redirect: "error",
          headers: expect.objectContaining({
            Authorization: "Api-Key " + profile.apiKey,
          }),
        }),
      );
      expect(response.status).toBe(500);
      expect(response.text).toContain("HTTP 307");
      expect(response.text).not.toMatch(/private|previous.invalid/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses JSON for stream=false without exposing provider-private fields", async () => {
    const complete = vi.fn(async () => completion);
    const response = await request(
      { stream: false, messages: [{ role: "user", content: "🧬" }] },
      complete,
    );
    expect(response.status).toBe(200);
    expect(response.mime).toContain("application/json");
    expect(response.text).not.toContain("private");
    expect(JSON.parse(response.text)).toMatchObject({
      type: "message",
      role: "assistant",
      model: "test",
      id: "msg_test",
      content: [
        { type: "text", text: "Hello\nПривет" },
        {
          type: "tool_use",
          id: "a",
          name: "read",
          input: { path: "file.txt" },
        },
      ],
      stop_reason: "tool_use",
      usage: { input_tokens: 123, output_tokens: 10 },
    });
    expect(complete).toHaveBeenCalledWith(profile, {
      stream: false,
      messages: [{ role: "user", content: "🧬" }],
    });
  });

  it("streams complete events for mixed text and tools", async () => {
    const response = await request({ stream: true });
    expect(response.mime).toContain("text/event-stream");
    const events = response.text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)));
    expect(events.map((event) => event.type)).toEqual([
      "message_start",
      "content_block_start",
      "content_block_delta",
      "content_block_stop",
      "content_block_start",
      "content_block_delta",
      "content_block_stop",
      "message_delta",
      "message_stop",
    ]);
    expect(events[0].message.usage).toEqual({
      input_tokens: 123,
      output_tokens: 0,
    });
    expect(events[2].delta.text).toBe("Hello\nПривет");
    expect(events[5].index).toBe(1);
    expect(JSON.parse(events[5].delta.partial_json)).toEqual({
      path: "file.txt",
    });
    expect(events[7].delta.stop_reason).toBe("tool_use");
    expect(events[7].usage.output_tokens).toBe(10);
  });

  it("distinguishes partial answers from completed ones", () => {
    const response = {
      choices: [{ message: { content: "partial" }, finish_reason: "length" }],
    };
    expect(toAnthropicMessage("test", response).stop_reason).toBe("max_tokens");
  });

  it("does not turn internal reasoning or malformed tool payloads into a reply", () => {
    expect(() =>
      toAnthropicMessage("test", {
        choices: [{ message: { reasoning_content: "private" } }],
      }),
    ).toThrow("did not return any content");
    expect(() =>
      toAnthropicMessage("test", {
        choices: [
          {
            message: {
              tool_calls: [
                { function: { name: "edit", arguments: "invalid-private" } },
              ],
            },
          },
        ],
      }),
    ).toThrow("invalid tool arguments");
  });

  it("keeps all tool results adjacent to the requesting assistant turn", () => {
    const result = toOpenAiRequest("model", {
      system: "instructions",
      messages: [
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "a", name: "read", input: { path: "a" } },
            { type: "tool_use", id: "b", name: "read", input: { path: "b" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "text", text: "Next task" },
            { type: "tool_result", tool_use_id: "a", content: "result A" },
            {
              type: "tool_result",
              tool_use_id: "b",
              content: [{ type: "text", text: "result B" }],
            },
          ],
        },
      ],
      max_tokens: 90_000,
      tool_choice: { type: "any" },
      tools: [{ name: "read" }],
    });
    expect(result).toMatchObject({
      stream: false,
      max_tokens: 8192,
      tool_choice: "required",
      messages: [
        { role: "system", content: "instructions" },
        { role: "assistant", tool_calls: [{ id: "a" }, { id: "b" }] },
        { role: "tool", tool_call_id: "a", content: "result A" },
        { role: "tool", tool_call_id: "b", content: "result B" },
        { role: "user", content: "Next task" },
      ],
    });
  });

  it.each([false, true])(
    "redacts private provider errors for stream=%s",
    async (stream) => {
      const response = await request({ stream }, async () => {
        throw new Error("test-private");
      });
      expect(response.status).toBe(stream ? 200 : 500);
      expect(response.text).not.toContain("test-private");
      expect(response.text).toContain("The request failed");
    },
  );

  it("rejects malformed JSON locally without exposing it", async () => {
    const complete = vi.fn(async () => completion);
    const response = await request('{"secret":"test-private" bad}', complete);
    expect(response.status).toBe(400);
    expect(response.text).not.toContain("test-private");
    expect(complete).not.toHaveBeenCalled();
  });

  it("keeps the existing local count_tokens route free of upstream calls", async () => {
    const complete = vi.fn(async () => completion);
    const response = await request(
      { messages: ["example"] },
      complete,
      "/v1/messages/count_tokens/",
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(response.text).input_tokens).toBeGreaterThan(0);
    expect(complete).not.toHaveBeenCalled();
  });
});
