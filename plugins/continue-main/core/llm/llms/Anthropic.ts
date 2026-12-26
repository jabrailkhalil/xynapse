import {
  Tool as AnthropicTool,
  ContentBlockParam,
  Message,
  MessageCreateParams,
  MessageParam,
  RawMessageStreamEvent,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages.mjs";
import {
  addCacheControlToLastTwoUserMessages,
  getAnthropicHeaders,
  getAnthropicMediaTypeFromDataUrl,
} from "@xynapse/openai-adapters";
import {
  ChatMessage,
  CompletionOptions,
  LLMOptions,
  MessageContent,
  Tool,
  ToolCallDelta,
} from "../../index.js";
import { safeParseToolCallArgs } from "../../tools/parseArgs.js";
import { renderChatMessage, stripImages } from "../../util/messageContent.js";
import { PublicError } from "../../util/publicError.js";
import { extractBase64FromDataUrl } from "../../util/url.js";
import { DEFAULT_REASONING_TOKENS } from "../constants.js";
import { BaseLLM } from "../index.js";
import { anthropicMessages, anthropicStream } from "./anthropicMessages.js";
import {
  assistantText,
  readResponseJson,
  responseEvents,
} from "./chatStream.js";

class Anthropic extends BaseLLM {
  static providerName = "anthropic";
  static defaultOptions: Partial<LLMOptions> = {
    model: "anthropic-model",
    completionOptions: {
      model: "anthropic-model",
      maxTokens: 8192,
    },
    apiBase: "https://api.anthropic.com/v1/",
  };

  private convertToolToAnthropicTool(tool: Tool): AnthropicTool {
    return {
      name: tool.function.name,
      description: tool.function.description,
      input_schema: (tool.function.parameters as AnthropicTool.InputSchema) ?? {
        // TODO unsafe tool.function.parameters casting
        type: "object",
      },
    };
  }

  // Public for use within VertexAI
  public convertArgs(
    options: CompletionOptions,
  ): Omit<MessageCreateParams, "messages"> {
    const finalOptions = {
      top_k: options.topK,
      top_p: options.topP,
      temperature: options.temperature,
      max_tokens: options.maxTokens ?? 2048,
      model: options.model,
      stop_sequences: options.stop?.filter((x) => x.trim() !== ""),
      stream: options.stream ?? true,
      tools: options.tools?.map(this.convertToolToAnthropicTool),
      thinking: options.reasoning
        ? {
            type: "enabled" as const,
            budget_tokens:
              options.reasoningBudgetTokens ?? DEFAULT_REASONING_TOKENS,
          }
        : undefined,
      tool_choice: options.toolChoice
        ? {
            type: "tool" as const,
            name: options.toolChoice.function.name,
          }
        : undefined,
    };

    return finalOptions;
  }

  private convertMessageContentToBlocks(
    content: MessageContent,
  ): ContentBlockParam[] {
    const parts: ContentBlockParam[] = [];
    if (typeof content === "string") {
      if (content) {
        parts.push({
          type: "text",
          text: content,
        });
      }
    } else {
      for (const part of content) {
        if (part.type === "text") {
          if (part.text) {
            parts.push({
              type: "text",
              text: part.text,
            });
          }
        } else {
          const base64Data = extractBase64FromDataUrl(part.imageUrl.url);
          if (base64Data) {
            parts.push({
              type: "image",
              source: {
                type: "base64",
                media_type: getAnthropicMediaTypeFromDataUrl(part.imageUrl.url),
                data: base64Data,
              },
            });
          } else {
            console.warn(
              "Anthropic: skipping image with invalid data URL format",
              part.imageUrl.url,
            );
          }
        }
      }
    }
    return parts;
  }

  private convertToolCallsToBlocks(
    toolCall: ToolCallDelta,
  ): ToolUseBlock | undefined {
    const toolCallId = toolCall.id;
    const toolName = toolCall.function?.name;
    if (toolCallId && toolName) {
      return {
        type: "tool_use",
        id: toolCallId,
        name: toolName,
        input: safeParseToolCallArgs(toolCall),
      };
    }
  }

  private getContentBlocksFromChatMessage(
    message: ChatMessage,
  ): ContentBlockParam[] {
    switch (message.role) {
      // One tool message = one tool_result block
      case "tool":
        return [
          {
            type: "tool_result",
            tool_use_id: message.toolCallId,
            content: renderChatMessage(message) || undefined,
          },
        ];
      case "user":
        return this.convertMessageContentToBlocks(message.content);
      case "thinking":
        if (message.redactedThinking) {
          return [
            {
              type: "redacted_thinking",
              data: message.redactedThinking,
            },
          ];
        }
        // Strip thinking that has no signature
        const signature = message.signature;
        if (!signature) {
          return [];
        }
        if (typeof message.content === "string") {
          if (!message.content) {
            return [];
          }
          return [
            {
              type: "thinking",
              thinking: message.content,
              signature,
            },
          ];
        }
        const textParts = message.content
          .filter((p) => p.type === "text")
          .filter((p) => !!p.text);
        return textParts.map((part) => ({
          type: "thinking",
          thinking: part.text,
          signature,
        }));
      case "assistant":
        const blocks: ContentBlockParam[] = this.convertMessageContentToBlocks(
          message.content,
        );
        // If any tool calls are present, always put them last
        // Loses order vs what was originally sent, but they typically come last
        for (const toolCall of message.toolCalls ?? []) {
          const block = this.convertToolCallsToBlocks(toolCall);
          if (block) {
            blocks.push(block);
          }
        }
        return blocks;
      // system, etc.
      default:
        return [];
    }
  }

  public convertMessages(
    msgs: ChatMessage[],
    cachePrompt: boolean,
  ): MessageParam[] {
    const nonSystemMessages = msgs.filter((m) => m.role !== "system");

    const convertedMessages: MessageParam[] = [];
    let currentRole: "user" | "assistant" | undefined = undefined;
    let currentParts: ContentBlockParam[] = [];

    const flushCurrentMessage = () => {
      if (currentRole && currentParts.length > 0) {
        convertedMessages.push({
          role: currentRole,
          content: currentParts,
        });
        currentParts = [];
      }
    };

    for (const message of nonSystemMessages) {
      const newRole =
        message.role === "user" || message.role === "tool"
          ? "user"
          : "assistant";
      if (currentRole !== newRole) {
        flushCurrentMessage();
        currentRole = newRole;
      }
      currentParts.push(...this.getContentBlocksFromChatMessage(message));
    }
    flushCurrentMessage();

    if (cachePrompt) {
      addCacheControlToLastTwoUserMessages(convertedMessages);
    }

    return convertedMessages;
  }

  protected async *_streamComplete(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<string> {
    yield* assistantText(
      this._streamChat([{ role: "user", content: prompt }], signal, options),
    );
  }

  // Also used by the Vertex AI transport.
  async *handleResponse(
    response: any,
    stream: boolean | undefined,
  ): AsyncGenerator<ChatMessage> {
    yield* this.readResponse(response, stream);
  }

  private async *readResponse(
    response: Response,
    stream: boolean | undefined,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatMessage> {
    signal?.throwIfAborted();
    if (response.status === 499) return;
    if (!response.ok) {
      throw new PublicError(
        `Anthropic request failed (HTTP ${response.status}). Check provider access and try again.`,
      );
    }
    if (stream === false) {
      const body = await readResponseJson<Message>(response, signal);
      for (const message of anthropicMessages(body)) {
        signal?.throwIfAborted();
        yield message;
      }
      return;
    }
    yield* anthropicStream(
      responseEvents<RawMessageStreamEvent>(response, signal),
    );
  }

  protected async *_streamChat(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    signal.throwIfAborted();
    if (!this.apiKey || this.apiKey === "") {
      throw new Error(
        "Request not sent. You have an Anthropic model configured in your config.json, but the API key is not set.",
      );
    }

    const systemMessage = stripImages(
      messages.filter((m) => m.role === "system")[0]?.content ?? "",
    );
    const shouldCacheSystemMessage = !!(
      this.cacheBehavior?.cacheSystemMessage && systemMessage
    );
    const shouldCachePrompt = !!(
      this.cacheBehavior?.cacheConversation ||
      this.completionOptions.promptCaching
    );

    const msgs = this.convertMessages(messages, shouldCachePrompt);
    const headers = getAnthropicHeaders(
      this.apiKey,
      shouldCacheSystemMessage || shouldCachePrompt,
    );

    const body: MessageCreateParams = {
      ...this.convertArgs(options),
      messages: msgs,
      system: shouldCacheSystemMessage
        ? [
            {
              type: "text",
              text: systemMessage,
              cache_control: { type: "ephemeral" },
            },
          ]
        : systemMessage,
    };

    const response = await this.fetch(new URL("messages", this.apiBase), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });

    yield* this.readResponse(response, options.stream, signal);
  }
}

export default Anthropic;
