import { describe, expect, it, vi } from "vitest";
import { OpenAIApi } from "../apis/OpenAI.js";
import { createAdapterTests } from "./adapter-test-utils.js";

// Mock the fetch package (not needed for OpenAI but required by the shared test utils)
vi.mock("@xynapse/fetch", async () => {
  const actual = await vi.importActual("@xynapse/fetch");
  return {
    ...actual,
    fetchwithRequestOptions: vi.fn(),
  };
});

describe("OpenAI Adapter Tests", () => {
  it("preserves text and terminal events when every delta carries usage", async () => {
    const api = new OpenAIApi({ provider: "openai", apiKey: "test-value" });
    const items = [
      {
        choices: [{ delta: { content: "A" }, finish_reason: null }],
        usage: { completion_tokens: 1 },
      },
      {
        choices: [{ delta: {}, finish_reason: "length" }],
        usage: { completion_tokens: 2 },
      },
      { choices: [], usage: { completion_tokens: 2 } },
    ];
    api.openai.chat.completions.create = vi.fn().mockReturnValue({
      asResponse: async () =>
        new Response(
          items
            .map((item) => "data: " + JSON.stringify(item) + "\n\n")
            .join(""),
        ),
    });
    const chunks = [];
    for await (const chunk of api.chatCompletionStream(
      { model: "gpt-4o-mini", stream: true, messages: [] },
      new AbortController().signal,
    ))
      chunks.push(chunk);
    expect(chunks).toEqual(items);
  });

  createAdapterTests({
    providerName: "openai",
    config: {
      provider: "openai",
      apiKey: "test-api-key",
      apiBase: "https://api.openai.com/v1/",
    },
    expectedApiBase: "https://api.openai.com/v1/",
    customHeaders: {
      authorization: "Bearer test-api-key",
      "content-type": "application/json",
      accept: "application/json",
    },
  });
});
