import { describe, expect, test, vi } from "vitest";
import { runBvc, type BvcResult } from "../../../packages/bvc/src/index.js";
import Ollama from "./Ollama.js";

// Transport tests have no dependency on local logging or its SQLite driver.
vi.mock("../../data/devdataSqlite.js", () => ({ DevDataSqliteDb: {} }));
vi.mock("../../data/log.js", () => ({ DataLogger: {} }));

class LocalOllama extends Ollama {
  constructor(private readonly responseText: string) {
    // Skip the constructor's model discovery request.
    super({ model: "AUTODETECT" });
  }

  override async fetch(): Promise<Response> {
    return new Response(this.responseText);
  }

  async read(stream = true) {
    const chunks = [];
    for await (const chunk of this._streamChat(
      [{ role: "user", content: "test" }],
      new AbortController().signal,
      { model: "mock", stream },
    )) {
      chunks.push(chunk);
    }
    return chunks;
  }
}

function local(...frames: unknown[]) {
  return new LocalOllama(
    frames.map((frame) => JSON.stringify(frame)).join("\n"),
  );
}

const message = { role: "assistant", content: "answer" };

describe("Ollama chat completion evidence", () => {
  test("reads a terminal record without a message or trailing newline", async () => {
    const chunks = await local(
      {
        message: { role: "assistant", content: "", thinking: "internal" },
        done: false,
      },
      { message, done: false },
      { done: true, done_reason: "stop", prompt_eval_count: 7, eval_count: 3 },
    ).read();
    expect(chunks).toEqual([
      { role: "thinking", content: "internal" },
      message,
      {
        role: "assistant",
        content: "",
        metadata: { finishReason: "stop" },
        usage: { promptTokens: 7, completionTokens: 3 },
      },
    ]);
  });

  test.each([
    { done: false, done_reason: "stop" },
    { done_reason: "stop" },
    { done: true },
    { done: true, done_reason: "" },
    { done: true, done_reason: "unknown" },
    { done: true, done_reason: "end_turn" },
    { done: true, done_reason: "load" },
  ])("leaves ambiguous status unconfirmed for %j", async (fields) => {
    const llm = local({ message, ...fields });
    expect(await llm.read()).toEqual([message]);
    expect(await llm.read(false)).toEqual([message]);
  });

  test.each(["stop", "length"])(
    "preserves %s with text and thinking in one response",
    async (reason) => {
      const llm = local({
        message: { ...message, thinking: "internal" },
        done: true,
        done_reason: reason,
        prompt_eval_count: 11,
        eval_count: 4,
      });
      const expected = [
        { role: "thinking", content: "internal" },
        {
          ...message,
          metadata: { finishReason: reason },
          usage: { promptTokens: 11, completionTokens: 4 },
        },
      ];
      expect(await llm.read()).toEqual(expected);
      expect(await llm.read(false)).toEqual(expected);
    },
  );

  test("preserves a length cutoff after thinking alone", async () => {
    const chunks = await local({
      message: { role: "assistant", thinking: "internal" },
      done: true,
      done_reason: "length",
    }).read();
    expect(chunks).toEqual([
      { role: "thinking", content: "internal" },
      { role: "assistant", content: "", metadata: { finishReason: "length" } },
    ]);
  });

  test("keeps a tool call alongside thinking and distinguishes a tool turn", async () => {
    const chunks = await local(
      {
        message: {
          role: "assistant",
          content: "",
          thinking: "internal",
          tool_calls: [{ function: { name: "lookup", arguments: { id: 2 } } }],
        },
        done: false,
      },
      {
        message: { role: "assistant", content: "" },
        done: true,
        done_reason: "stop",
      },
    ).read();
    expect(chunks).toMatchObject([
      { role: "thinking", content: "internal" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ function: { name: "lookup", arguments: '{"id":2}' } }],
      },
      {
        role: "assistant",
        content: "",
        metadata: { finishReason: "tool_calls" },
      },
    ]);
  });

  test("retains the n8n thinking channel without synthesizing completion", async () => {
    const chunks = await local(
      { type: "item", content: "<think>" },
      { type: "item", content: "internal" },
      { type: "item", content: "</think>" },
      { type: "item", content: "visible" },
    ).read();
    expect(chunks.filter((chunk) => chunk.role === "assistant")).toEqual([
      { role: "assistant", content: "visible" },
    ]);
  });

  test("does not mask provider errors or a malformed final record", async () => {
    await expect(
      local({ message, done: false }, { error: "failed" }).read(),
    ).rejects.toThrow("failed");
    await expect(new LocalOllama('{"done":true').read()).rejects.toThrow(
      "Error parsing Ollama chat response",
    );
  });

  test.each(["stop", "length", undefined])(
    "strict BVC evaluates the same valid plan with done_reason %s",
    async (done_reason) => {
      const plan = [
        "# Project Plan",
        "## Description\nFix the parser.",
        "## Disputed Decisions\nKeep all objections.",
        "## File Structure\nsrc/parser.ts",
        "## File Descriptions\nParser implementation.",
        "## Implementation Order\n1. Add regression tests.",
        "## Technologies\nTypeScript.",
      ].join("\n\n");
      const llm = local(
        {
          message: { ...message, content: plan, thinking: "internal" },
          done: false,
        },
        { done: true, done_reason },
      );
      let result: BvcResult | undefined;
      for await (const event of runBvc({
        task: "Fix the parser",
        roles: [{ name: "Planner", modelId: "mock" }],
        options: { mode: "single", requireConfirmedSynthesis: true },
        adapter: {
          async *stream() {
            for (const chunk of await llm.read()) {
              if (chunk.role !== "assistant") continue;
              const reason = chunk.metadata?.finishReason;
              yield {
                text: String(chunk.content),
                finishReason:
                  reason === "stop" || reason === "length" ? reason : "unknown",
              };
            }
          },
        },
      })) {
        if (event.type === "complete") result = event.result;
      }
      expect(result?.calls[0].completionConfirmed).toBe(done_reason === "stop");
      expect(result?.calls[0].outputChars).toBe(plan.length);
      expect(result?.status).toBe(
        done_reason === "stop" ? "planned" : "failed",
      );
      expect(result?.plan).toBe(done_reason === "stop" ? plan : undefined);
    },
  );
});
