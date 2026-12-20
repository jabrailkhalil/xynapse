import { PublicError } from "../../../../core/util/publicError";

export type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function blocks(value: unknown): JsonObject[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonObject => Boolean(object(item)))
    : [];
}

function extractText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item;
        const block = object(item);
        switch (block?.type) {
          case "text":
            return String(block.text ?? "");
          case "tool_result":
            return extractText(block.content);
          case "image":
          case "image_url":
            return "[image]";
          default:
            return "";
        }
      })
      .filter(Boolean)
      .join("\n");
  }
  const text = object(value)?.text;
  return typeof text === "string" ? text : JSON.stringify(value);
}

function toOpenAiMessages(body: JsonObject) {
  const messages: JsonObject[] = [];
  const systemText = extractText(body.system);
  if (systemText) messages.push({ role: "system", content: systemText });
  for (const raw of blocks(body.messages)) {
    const role = raw.role === "assistant" ? "assistant" : "user";
    if (!Array.isArray(raw.content)) {
      messages.push({ role, content: extractText(raw.content) });
      continue;
    }
    const parts = blocks(raw.content);
    if (role === "assistant") {
      const toolCalls = parts
        .filter((block) => block.type === "tool_use")
        .map((block, index) => ({
          id: block.id || "toolu_" + messages.length + "_" + index,
          type: "function",
          function: {
            name: block.name || "tool",
            arguments:
              typeof block.input === "string"
                ? block.input
                : JSON.stringify(block.input ?? {}),
          },
        }));
      messages.push({
        role,
        content: extractText(raw.content) || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    // Tool results must immediately follow the assistant's tool calls, even
    // when the same incoming turn also contains the user's next instruction.
    const results = parts.filter((item) => item.type === "tool_result");
    for (const result of results) {
      messages.push({
        role: "tool",
        tool_call_id: result.tool_use_id || result.id || "toolu_unknown",
        content: extractText(result.content),
      });
    }
    const text = extractText(
      raw.content.filter((item) => object(item)?.type !== "tool_result"),
    );
    if (text || !results.length) messages.push({ role, content: text });
  }
  return messages;
}

function toOpenAiToolChoice(value: unknown) {
  const choice = object(value);
  if (choice?.type === "none") return "none";
  if (choice?.type === "any") return "required";
  if (choice?.type === "tool" && choice.name) {
    return { type: "function", function: { name: choice.name } };
  }
  return undefined;
}

export function toOpenAiRequest(modelUri: string, body: JsonObject) {
  const requestedMax = Number(body.max_tokens);
  const request: JsonObject = {
    model: modelUri,
    messages: toOpenAiMessages(body),
    max_tokens: Number.isFinite(requestedMax)
      ? Math.max(1, Math.min(Math.floor(requestedMax), 8192))
      : 8192,
    temperature: Number.isFinite(Number(body.temperature))
      ? Number(body.temperature)
      : 0.3,
    stream: false,
  };
  const tools = blocks(body.tools);
  if (tools.length) {
    request.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description ?? "",
        parameters: tool.input_schema ?? { type: "object", properties: {} },
      },
    }));
  }
  const toolChoice = toOpenAiToolChoice(body.tool_choice);
  if (toolChoice) request.tool_choice = toolChoice;
  if (Number.isFinite(Number(body.top_p))) request.top_p = Number(body.top_p);
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0) {
    request.stop = body.stop_sequences;
  }
  return request;
}

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: JsonObject };

function toolInput(raw: unknown) {
  let parsed = raw ?? {};
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed || "{}");
    } catch {
      throw new PublicError("The provider returned invalid tool arguments.");
    }
  }
  const input = object(parsed);
  if (!input)
    throw new PublicError("The provider returned invalid tool arguments.");
  return input;
}

/** Convert the completion once so JSON and SSE agree about text, tools and usage. */
export function toAnthropicMessage(model: string, completion: unknown) {
  const response = object(completion);
  const choice = blocks(response?.choices)[0];
  const message = object(choice?.message);
  if (!message) throw new PublicError("The provider did not return a message.");
  const content: ContentBlock[] = [];
  const text = extractText(message.content);
  if (text) content.push({ type: "text", text });
  const calls = blocks(message.tool_calls);
  for (const call of calls) {
    const fn = object(call.function);
    if (typeof fn?.name !== "string" || !fn.name) {
      throw new PublicError("The provider returned an invalid tool call.");
    }
    content.push({
      type: "tool_use",
      id: String(call.id || "toolu_" + Date.now() + "_" + content.length),
      name: fn.name,
      input: toolInput(fn.arguments),
    });
  }
  const usage = object(response?.usage);
  const limited = choice.finish_reason === "length";
  if (!content.length && !limited)
    throw new PublicError("The provider did not return any content.");
  return {
    id: response?.id || "msg_" + Date.now(),
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: limited
      ? "max_tokens"
      : calls.length
      ? "tool_use"
      : "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: usage?.prompt_tokens ?? 0,
      output_tokens: usage?.completion_tokens ?? 0,
    },
  };
}

export function* anthropicEvents(
  message: ReturnType<typeof toAnthropicMessage>,
) {
  yield {
    type: "message_start",
    message: {
      ...message,
      content: [],
      stop_reason: null,
      usage: { ...message.usage, output_tokens: 0 },
    },
  };
  for (const [index, block] of message.content.entries()) {
    const tool = block.type === "tool_use";
    yield {
      type: "content_block_start",
      index,
      content_block: tool
        ? { ...block, input: {} }
        : { type: "text", text: "" },
    };
    yield {
      type: "content_block_delta",
      index,
      delta: tool
        ? {
            type: "input_json_delta",
            partial_json: JSON.stringify(block.input),
          }
        : { type: "text_delta", text: block.text },
    };
    yield { type: "content_block_stop", index };
  }
  yield {
    type: "message_delta",
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: message.usage.output_tokens },
  };
  yield { type: "message_stop" };
}
