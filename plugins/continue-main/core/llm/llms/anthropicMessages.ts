import type {
  ContentBlock,
  Message,
  MessageDeltaUsage,
  RawMessageStreamEvent,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages.mjs";
import type {
  AssistantChatMessage,
  ChatMessage,
  ThinkingChatMessage,
  Usage,
} from "../../index.js";
import { PublicError } from "../../util/publicError.js";

function convertUsage(raw?: Partial<MessageDeltaUsage>): Usage | undefined {
  const input = raw?.input_tokens;
  const output = raw?.output_tokens;
  if (typeof input !== "number" || typeof output !== "number") return;
  return {
    promptTokens: input,
    completionTokens: output,
    promptTokensDetails: {
      cachedTokens: raw?.cache_read_input_tokens ?? undefined,
      cacheWriteTokens: raw?.cache_creation_input_tokens ?? undefined,
    },
  };
}

function toolMessage(block: ToolUseBlock, args: string): AssistantChatMessage {
  return {
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id: block.id,
        type: "function",
        function: { name: block.name, arguments: args },
      },
    ],
  };
}

function blockMessage(
  block: ContentBlock,
): AssistantChatMessage | ThinkingChatMessage | undefined {
  switch (block.type) {
    case "text":
      if (block.text) return { role: "assistant", content: block.text };
      break;
    case "thinking":
      if (block.thinking || block.signature) {
        return {
          role: "thinking",
          content: block.thinking ?? "",
          signature: block.signature,
        };
      }
      break;
    case "redacted_thinking":
      return { role: "thinking", content: "", redactedThinking: block.data };
    case "tool_use":
      return toolMessage(block, JSON.stringify(block.input ?? {}));
  }
}

export function* anthropicMessages(message: Message): Generator<ChatMessage> {
  if (!Array.isArray(message.content))
    throw new PublicError(
      "Anthropic returned a response without content blocks.",
    );

  // Attach accounting only once, to the last assistant item.
  let last: AssistantChatMessage | ThinkingChatMessage | undefined;
  for (const block of message.content) {
    const next = blockMessage(block);
    if (!next) continue;
    if (last) yield last;
    last = next;
  }
  if (last?.role === "thinking") {
    yield last;
    last = undefined;
  }
  const usage = convertUsage(message.usage);
  const cost = usage && {
    inputTokens: usage.promptTokens,
    outputTokens: usage.completionTokens,
    totalTokens: usage.promptTokens + usage.completionTokens,
  };
  yield {
    ...(last ?? { role: "assistant", content: "" }),
    metadata: message.stop_reason
      ? { finishReason: message.stop_reason }
      : undefined,
    usage,
    ...(cost && { cost }),
  };
}

export async function* anthropicStream(
  events: AsyncIterable<RawMessageStreamEvent>,
): AsyncGenerator<ChatMessage> {
  let tool:
    | { block: ToolUseBlock; index: number; hasArgs: boolean }
    | undefined;
  let finishReason: string | undefined;
  let counts: Partial<MessageDeltaUsage> = {};

  for await (const event of events) {
    if (event.type === "message_stop") break;
    switch (event.type) {
      case "message_start":
        // Initial output_tokens is provisional until the message delta.
        counts = { ...event.message.usage, output_tokens: undefined };
        break;
      case "message_delta": {
        finishReason = event.delta.stop_reason ?? finishReason;
        // These are cumulative snapshots. Null fields leave earlier counts intact.
        const delta = event.usage;
        counts = {
          input_tokens: delta?.input_tokens ?? counts.input_tokens,
          output_tokens: delta?.output_tokens ?? counts.output_tokens,
          cache_read_input_tokens:
            delta?.cache_read_input_tokens ?? counts.cache_read_input_tokens,
          cache_creation_input_tokens:
            delta?.cache_creation_input_tokens ??
            counts.cache_creation_input_tokens,
        };
        break;
      }
      case "content_block_start": {
        const block = event.content_block;
        if (block.type === "tool_use") {
          tool = { block, index: event.index, hasArgs: false };
        } else {
          const message = blockMessage(block);
          if (message) yield message;
        }
        break;
      }
      case "content_block_delta": {
        const delta = event.delta;
        switch (delta.type) {
          case "text_delta":
            yield { role: "assistant", content: delta.text };
            break;
          case "thinking_delta":
            yield { role: "thinking", content: delta.thinking };
            break;
          case "signature_delta":
            yield { role: "thinking", content: "", signature: delta.signature };
            break;
          case "input_json_delta":
            if (!tool || tool.index !== event.index)
              throw new PublicError(
                "Anthropic returned tool arguments without a matching tool.",
              );
            if (delta.partial_json) {
              tool.hasArgs = true;
              yield toolMessage(tool.block, delta.partial_json);
            }
            break;
        }
        break;
      }
      case "content_block_stop":
        // A no-argument call can close without sending any JSON fragments.
        if (tool && tool.index === event.index) {
          if (!tool.hasArgs)
            yield toolMessage(
              tool.block,
              JSON.stringify(tool.block.input ?? {}),
            );
          tool = undefined;
        }
        break;
    }
  }

  const usage = convertUsage(counts);
  if (usage || finishReason) {
    yield {
      role: "assistant",
      content: "",
      usage,
      metadata: finishReason ? { finishReason } : undefined,
    };
  }
}
