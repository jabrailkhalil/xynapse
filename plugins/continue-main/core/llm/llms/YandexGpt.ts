import { hasConflictingYandexRequestOptions } from "../../config/yandexRequestOptions.js";
import { ChatMessage, CompletionOptions, LLMOptions } from "../../index.js";
import { renderChatMessage } from "../../util/messageContent.js";
import { PublicError } from "../../util/publicError.js";
import { BaseLLM } from "../index.js";
import { assistantText, chatCompletionStream } from "./chatStream.js";

const YANDEX_OPENAI_API_BASE = "https://ai.api.cloud.yandex.net/v1";

function resolveEnvPlaceholder(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "";

  const match = trimmed.match(
    /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$|^\$([A-Za-z_][A-Za-z0-9_]*)$/,
  );
  const envName = match?.[1] ?? match?.[2];
  return envName ? process.env[envName]?.trim() ?? "" : trimmed;
}

/**
 * Yandex Cloud AI Studio provider using its current OpenAI-compatible API.
 *
 * The single endpoint supports native Yandex/Alice models and the third-party
 * language models exposed by the folder. Keep Models API URIs verbatim.
 * Only legacy short model IDs have an implicit `/latest` revision.
 */
class YandexGptLLM extends BaseLLM {
  static providerName = "yandex_gpt";
  static defaultOptions: Partial<LLMOptions> = {
    model: "yandexgpt-5-pro",
    apiBase: YANDEX_OPENAI_API_BASE,
    contextLength: 32768,
    completionOptions: {
      model: "yandexgpt-5-pro",
      maxTokens: 4096,
      temperature: 0.3,
    },
  };

  private readonly profileFolders: string[];
  private readonly keyReference: string;

  constructor(options: LLMOptions) {
    super(options);

    // Retain compatibility with the historical "API_KEY:FOLDER_ID" input.
    const rawApiKey = options.apiKey ?? "";
    const separator = rawApiKey.indexOf(":");
    this.keyReference = (
      separator >= 0 ? rawApiKey.slice(0, separator) : rawApiKey
    ).trim();
    const bundledFolderId =
      separator >= 0 ? rawApiKey.slice(separator + 1) : "";
    const legacy = options as LLMOptions & {
      folderId?: string;
      extraBodyProperties?: { folderId?: string };
    };
    this.profileFolders = [
      legacy.folderId,
      options.requestOptions?.extraBodyProperties?.folderId,
      legacy.extraBodyProperties?.folderId,
      bundledFolderId,
    ]
      .map(resolveEnvPlaceholder)
      .filter(Boolean);

    // folderId is transport configuration, not an OpenAI request field.
    const extra = this.requestOptions?.extraBodyProperties;
    if (extra && "folderId" in extra) {
      const { folderId: _folderId, ...extraBodyProperties } = extra;
      this.requestOptions = { ...this.requestOptions, extraBodyProperties };
    }

    this.apiBase = (this.apiBase || YANDEX_OPENAI_API_BASE).replace(/\/+$/, "");
    this.templateMessages = undefined;
  }

  // The host resolves short model IDs for native and Environment after the
  // transport-only folder has already been removed from the request body.
  get folderId(): string | undefined {
    return this.profileFolders[0];
  }

  private modelScope() {
    const model = this.model || "yandexgpt-5-pro";
    if (model.startsWith("gpt://")) {
      const folderId = /^gpt:\/\/([A-Za-z0-9_-]+)\/[^/?#\s][^?#\s]*$/.exec(
        model,
      )?.[1];
      if (!folderId)
        throw new PublicError("Yandex Cloud model URI is invalid.");
      if (this.profileFolders.some((folder) => folder !== folderId)) {
        throw new PublicError(
          "Yandex Cloud folder ID does not match the model URI.",
        );
      }
      return { folderId, model };
    }
    const folderId =
      this.profileFolders[0] || process.env.YANDEX_FOLDER_ID?.trim();
    if (!folderId) {
      throw new PublicError(
        "Yandex Cloud folder ID is missing. Set folderId or YANDEX_FOLDER_ID.",
      );
    }
    return {
      folderId,
      model: `gpt://${folderId}/${model}${
        model.includes("/") ? "" : "/latest"
      }`,
    };
  }

  private toOpenAIMessages(
    messages: ChatMessage[],
  ): Array<Record<string, any>> {
    return messages
      .filter((message) =>
        ["system", "user", "assistant", "tool"].includes(message.role),
      )
      .map((message) => {
        const content = renderChatMessage(message);
        if (message.role === "tool") {
          return {
            role: "tool",
            content,
            tool_call_id: message.toolCallId ?? "",
          };
        }

        if (message.role === "assistant" && message.toolCalls?.length) {
          return {
            role: "assistant",
            content: content || null,
            tool_calls: message.toolCalls.map((toolCall) => ({
              id: toolCall.id,
              type: "function",
              function: {
                name: toolCall.function?.name ?? "",
                arguments:
                  typeof toolCall.function?.arguments === "string"
                    ? toolCall.function.arguments
                    : JSON.stringify(toolCall.function?.arguments ?? {}),
              },
            })),
          };
        }

        return { role: message.role, content };
      });
  }

  private transport() {
    if (hasConflictingYandexRequestOptions(this.requestOptions)) {
      throw new PublicError(
        "Check Yandex Cloud requestOptions. Remove conflicting authentication or routing headers and enable TLS verification.",
      );
    }
    let endpoint: string;
    try {
      endpoint = new URL(`${this.apiBase}/chat/completions`).href;
    } catch {
      throw new PublicError("Yandex Cloud API endpoint is invalid.");
    }
    // Re-check the actual destination at request time. A profile can explicitly
    // select a literal key or an environment reference for its own endpoint.
    const official = endpoint === `${YANDEX_OPENAI_API_BASE}/chat/completions`;
    const key = this.keyReference
      ? resolveEnvPlaceholder(this.keyReference)
      : official
      ? process.env.YANDEX_API_KEY?.trim()
      : undefined;
    if (!key) {
      throw new PublicError(
        official
          ? "Yandex Cloud API key is missing. Set apiKey or YANDEX_API_KEY."
          : "Yandex Cloud API key is missing. Configure apiKey for the custom endpoint.",
      );
    }
    return { endpoint, key };
  }

  protected async *_streamChat(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    signal.throwIfAborted();
    const { endpoint, key } = this.transport();
    const { folderId, model } = this.modelScope();

    const body: Record<string, any> = {
      model,
      messages: this.toOpenAIMessages(messages),
      max_tokens: options.maxTokens ?? 4096,
      temperature: options.temperature ?? 0.3,
      stream: true,
    };

    if (options.topP !== undefined) body.top_p = options.topP;
    if (options.stop?.length) body.stop = options.stop;
    if (options.tools?.length) {
      body.tools = options.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.function.name,
          description: tool.function.description ?? "",
          parameters: tool.function.parameters ?? {
            type: "object",
            properties: {},
          },
        },
      }));
      if (options.toolChoice) body.tool_choice = options.toolChoice;
    }

    const response = await this.fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Api-Key ${key}`,
        "x-folder-id": folderId,
      },
      body: JSON.stringify(body),
      signal,
    });

    signal.throwIfAborted();
    if (!response.ok) {
      throw new PublicError(
        `Yandex Cloud API request failed (HTTP ${response.status}). Check provider access and try again.`,
      );
    }

    yield* chatCompletionStream(response, signal);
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
}

export default YandexGptLLM;
