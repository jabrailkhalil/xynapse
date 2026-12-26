import { describe, expect, test, vi } from "vitest";
import type { ChatMessage } from "../index.js";
import { BaseLLM } from "./index.js";

class FixtureModel extends BaseLLM {
  static providerName = "mock";

  constructor(private readonly snapshots: ChatMessage[]) {
    super({ model: "gpt-4" });
    this.templateMessages = undefined;
  }

  protected async *_streamChat(): AsyncGenerator<ChatMessage> {
    yield* this.snapshots;
  }
}

const prompt: ChatMessage[] = [{ role: "user", content: "Question" }];
const signal = new AbortController().signal;
const usage = { promptTokens: 7, completionTokens: 9 };
const chunks: ChatMessage[] = [
  { role: "thinking", content: "analysis" },
  {
    role: "thinking",
    content: [{ type: "text", text: " note" }],
    signature: "signed",
  },
  { role: "assistant", content: "Hello" },
  { role: "assistant", content: [{ type: "text", text: " world" }] },
  { role: "thinking", content: "", redactedThinking: "hidden" },
  {
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id: "call-1",
        type: "function",
        function: { name: "read", arguments: "{}" },
      },
    ],
  },
  {
    role: "assistant",
    content: "",
    metadata: { finishReason: "tool_calls" },
    usage,
  },
];

describe("BaseLLM chat output", () => {
  test("chat returns only visible text while accounting for reasoning separately", async () => {
    const model = new FixtureModel(chunks);
    const end = vi.spyOn(model as any, "_logEnd").mockReturnValue("success");
    expect(await model.chat(prompt, signal)).toEqual({
      role: "assistant",
      content: "Hello world",
    });
    const [, , visible, thinking, , counts] = end.mock.calls[0];
    expect(visible).not.toContain("analysis");
    expect(thinking).toBe("analysis note");
    expect(counts).toEqual(usage);
  });

  test("streamChat keeps signatures, redacted blocks, tool calls and terminal metadata", async () => {
    const model = new FixtureModel(chunks);
    vi.spyOn(model as any, "_logEnd").mockReturnValue("success");
    const result = [];
    for await (const message of model.streamChat(prompt, signal))
      result.push(message);
    expect(result).toEqual(chunks);
  });

  test("reasoning alone is never presented as a completed answer", async () => {
    const model = new FixtureModel([chunks[0]]);
    vi.spyOn(model as any, "_logEnd").mockReturnValue("success");
    expect((await model.chat(prompt, signal)).content).toBe("");
  });
});
