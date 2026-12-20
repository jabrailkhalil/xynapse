import type {
  ChatCompletion,
  ChatCompletionCreateParams,
  ChatCompletionMessageParam,
} from "openai/resources/index";
import type {
  Response as OpenAIResponse,
  ResponseCreateParamsBase,
  ResponseStreamEvent,
  Tool as ResponsesTool,
} from "openai/resources/responses/responses.mjs";

import { ChatMessage, CompletionOptions, LLMOptions } from "../../index.js";
import { renderChatMessage } from "../../util/messageContent.js";
import { PublicError } from "../../util/publicError.js";
import { BaseLLM } from "../index.js";
import {
  fromChatResponse,
  fromResponsesChunk,
  LlmApiRequestType,
  toChatBody,
  toResponsesInput,
} from "../openaiTypeConverters.js";
import {
  assistantText,
  chatCompletionStream,
  checkCompletionReason,
  readResponseJson,
  responseEvents,
} from "./chatStream.js";

const NON_CHAT_MODELS = [
  "text-davinci-002",
  "text-davinci-003",
  "code-davinci-002",
  "text-ada-001",
  "text-babbage-001",
  "text-curie-001",
  "davinci",
  "curie",
  "babbage",
  "ada",
];

function isChatOnlyModel(model: string): boolean {
  // gpt and o-series models
  return model.startsWith("gpt") || model.startsWith("o");
}

const formatMessageForO1OrGpt5 = (messages: ChatCompletionMessageParam[]) => {
  return messages?.map((message: any) => {
    if (message?.role === "system") {
      return {
        ...message,
        role: "developer",
      };
    }

    return message;
  });
};

class OpenAI extends BaseLLM {
  public useLegacyCompletionsEndpoint: boolean | undefined = undefined;

  constructor(options: LLMOptions) {
    super(options);
    this.useLegacyCompletionsEndpoint = options.useLegacyCompletionsEndpoint;
    this.apiVersion = options.apiVersion ?? "2023-07-01-preview";
  }

  static providerName = "openai";
  static defaultOptions: Partial<LLMOptions> | undefined = {
    apiBase: "https://api.openai.com/v1/",
    maxEmbeddingBatchSize: 128,
  };

  protected useOpenAIAdapterFor: (LlmApiRequestType | "*")[] = [
    "chat",
    "embed",
    "list",
    "rerank",
    "streamChat",
    "streamFim",
  ];

  protected _convertModelName(model: string): string {
    return model;
  }

  public isOSeriesOrGpt5Model(model?: string): boolean {
    return !!model && (!!model.match(/^o[0-9]+/) || model.includes("gpt-5"));
  }

  private isFireworksAiModel(model?: string): boolean {
    return !!model && model.startsWith("accounts/fireworks/models");
  }

  protected supportsPrediction(model: string): boolean {
    const SUPPORTED_MODELS = [
      "gpt-4o-mini",
      "gpt-4o",
      "mistral-large",
      "Fast-Apply",
    ];
    return SUPPORTED_MODELS.some((m) => model.includes(m));
  }

  protected extraBodyProperties(): Record<string, any> {
    return {};
  }

  protected getMaxStopWords(): number {
    const url = new URL(this.apiBase!);

    if (this.maxStopWords !== undefined) {
      return this.maxStopWords;
    } else if (url.host === "api.deepseek.com") {
      return 16;
    } else if (
      url.port === "1337" ||
      url.host === "api.openai.com" ||
      url.host === "api.groq.com" ||
      this.apiType === "azure"
    ) {
      return 4;
    } else {
      return Infinity;
    }
  }

  protected _convertArgs(
    options: CompletionOptions,
    messages: ChatMessage[],
  ): ChatCompletionCreateParams {
    const body = toChatBody(messages, options, {
      includeReasoningField: this.supportsReasoningField,
      includeReasoningDetailsField: this.supportsReasoningDetailsField,
    });
    if (body.prediction && !this.supportsPrediction(body.model)) {
      body.prediction = undefined;
    }
    this.applyChatModelOptions(body);
    return body;
  }

  protected _convertArgsResponses(
    options: CompletionOptions,
    messages: ChatMessage[],
  ): ResponseCreateParamsBase {
    // Specialized conversion for Responses API (strongly typed body)
    const model = options.model;

    const input = toResponsesInput(messages);

    const body: ResponseCreateParamsBase = {
      model,
      input,
      temperature: options.temperature ?? null,
      top_p: options.topP ?? null,
      reasoning: {
        effort: "medium",
        summary: "auto",
      },
      include: ["reasoning.encrypted_content"],
    };

    // Tools support for Responses API (schema differs from Chat Completions)
    if (options.tools?.length) {
      body.tools = options.tools
        .filter((t) => !t.type || t.type === "function")
        .map(
          (t) =>
            ({
              type: "function",
              name: t.function.name,
              description: t.function.description ?? undefined,
              parameters: t.function.parameters ?? undefined,
              strict: t.function.strict ?? undefined,
            } as ResponsesTool),
        );
    }
    if (options.toolChoice) {
      body.tool_choice = {
        type: "function",
        name: options.toolChoice.function.name,
      } as ResponseCreateParamsBase["tool_choice"];
    }

    if (typeof options.maxTokens === "number") {
      body.max_output_tokens = options.maxTokens;
    }

    if (model === "o1") {
      body.stream = false;
    }

    return body;
  }

  protected _getHeaders() {
    return {
      "Content-Type": "application/json",
      ...(this.apiKey && { Authorization: `Bearer ${this.apiKey}` }),
      "api-key": this.apiKey ?? "", // For Azure
    };
  }

  protected async _complete(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): Promise<string> {
    let completion = "";
    // Some subclasses override _streamComplete to use a legacy endpoint.
    for await (const text of this.promptText(prompt, signal, options)) {
      completion += text;
    }

    return completion;
  }

  protected _getEndpoint(
    endpoint: "chat/completions" | "completions" | "models" | "responses",
  ) {
    if (!this.apiBase) {
      throw new Error(
        "No API base URL provided. Please set the 'apiBase' option in config.json",
      );
    }

    if (this.apiType?.includes("azure")) {
      // Default is `azure-openai`, but previously was `azure`
      const isAzureOpenAI =
        this.apiType === "azure-openai" || this.apiType === "azure";

      const path = isAzureOpenAI
        ? `openai/deployments/${this.deployment}/${endpoint}`
        : endpoint;

      const version = this.apiVersion ? `?api-version=${this.apiVersion}` : "";
      return new URL(`${path}${version}`, this.apiBase);
    }

    return new URL(endpoint, this.apiBase);
  }

  protected async *_streamComplete(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<string> {
    yield* this.promptText(prompt, signal, options);
  }

  private promptText(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ) {
    return assistantText(
      this._streamChat([{ role: "user", content: prompt }], signal, options),
    );
  }

  // Both the native transport and the SDK adapter apply these model rules.
  private applyChatModelOptions(body: ChatCompletionCreateParams): void {
    body.stop = body.stop?.slice(0, this.getMaxStopWords());

    // OpenAI o1-preview and o1-mini or o3-mini:
    if (this.isOSeriesOrGpt5Model(body.model)) {
      // a) use max_completion_tokens instead of max_tokens
      body.max_completion_tokens = body.max_tokens;
      body.max_tokens = undefined;

      // b) don't support system message
      body.messages = formatMessageForO1OrGpt5(body.messages);
    }

    if (body.model === "o1") {
      // o1 doesn't support streaming
      body.stream = false;
    }

    if (body.prediction && this.supportsPrediction(body.model)) {
      if (body.presence_penalty) {
        // prediction doesn't support > 0
        body.presence_penalty = undefined;
      }
      if (body.frequency_penalty) {
        // prediction doesn't support > 0
        body.frequency_penalty = undefined;
      }
      body.max_completion_tokens = undefined;
    }
  }

  protected modifyChatBody(
    body: ChatCompletionCreateParams,
  ): ChatCompletionCreateParams {
    this.applyChatModelOptions(body);
    if (body.tools?.length) {
      if (this.isFireworksAiModel(body.model)) {
        // fireworks.ai does not support parallel tool calls, but their api expects this to be true anyway otherwise they return an error.
        // tooling works with them as a inference provider once this is set to true.
        // https://docs.fireworks.ai/guides/function-calling#openai-compatibility
        body.parallel_tool_calls = true;
      }
      // To ensure schema adherence: https://platform.openai.com/docs/guides/function-calling#parallel-function-calling-and-structured-outputs
      // In practice, setting this to true and asking for multiple tool calls
      // leads to "arguments" being something like '{"file": "test.ts"}{"file": "test.js"}'
      // o3 does not support this
      if (!body.model.startsWith("o3")) {
        body.parallel_tool_calls = false;
      }
    }

    return body;
  }

  protected async *_legacystreamComplete(
    prompt: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<string> {
    signal.throwIfAborted();
    const args: any = this._convertArgs(options, []);
    args.prompt = prompt;
    args.messages = undefined;

    const response = await this.fetch(this._getEndpoint("completions"), {
      method: "POST",
      headers: this._getHeaders(),
      body: JSON.stringify({
        ...args,
        stream: true,
        ...this.extraBodyProperties(),
      }),
      signal,
    });

    for await (const value of responseEvents<{
      choices?: { text?: string }[];
      finish_reason?: string;
    }>(response, signal)) {
      if (value.choices?.[0]?.text && value.finish_reason !== "eos") {
        yield value.choices[0].text;
      }
    }
  }

  protected async *_streamChat(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    signal.throwIfAborted();
    if (
      !isChatOnlyModel(options.model) &&
      this.supportsCompletions() &&
      (NON_CHAT_MODELS.includes(options.model) ||
        this.useLegacyCompletionsEndpoint ||
        options.raw)
    ) {
      for await (const content of this._legacystreamComplete(
        renderChatMessage(messages[messages.length - 1]),
        signal,
        options,
      )) {
        yield {
          role: "assistant",
          content,
        };
      }
      return;
    }

    const body = this._convertArgs(options, messages);

    const response = await this.fetch(this._getEndpoint("chat/completions"), {
      method: "POST",
      headers: this._getHeaders(),
      body: JSON.stringify({
        ...body,
        ...this.extraBodyProperties(),
      }),
      signal,
    });

    signal.throwIfAborted();
    if (response.status === 499) return;
    if (body.stream === false) {
      const data = await readResponseJson<ChatCompletion>(response, signal);
      if (!data.choices?.[0]?.message) {
        throw new PublicError("The provider returned no chat message.");
      }
      checkCompletionReason(data.choices[0].finish_reason);
      for (const message of fromChatResponse(data)) {
        signal.throwIfAborted();
        yield message;
      }
      return;
    }

    yield* chatCompletionStream(response, signal);
  }

  protected async *_streamResponses(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<ChatMessage> {
    signal.throwIfAborted();
    if (!this.isOSeriesOrGpt5Model(options.model)) {
      return;
    }

    const body = this._convertArgsResponses(options, messages);

    // o1 does not support streaming
    if (body.model === "o1") {
      const res = await this._responses(messages, signal, options);
      for (const message of Array.isArray(res) ? res : [res]) {
        signal.throwIfAborted();
        yield message;
      }
      return;
    }

    const response = await this.fetch(this._getEndpoint("responses"), {
      method: "POST",
      headers: this._getHeaders(),
      body: JSON.stringify({
        ...body,
        stream: true,
        ...this.extraBodyProperties(),
      }),
      signal,
    });

    for await (const evt of responseEvents<ResponseStreamEvent>(
      response,
      signal,
    )) {
      const msg = fromResponsesChunk(evt);
      if (msg) yield* Array.isArray(msg) ? msg : [msg];
      if (evt.type === "response.failed") {
        throw new Error(
          `Responses API failed: ${
            evt.response?.error?.message || "unknown error"
          }`,
        );
      }
      if (
        evt.type === "response.completed" ||
        evt.type === "response.incomplete"
      )
        return;
    }
    throw new Error("Responses API stream ended before a terminal event.");
  }

  protected async _responses(
    messages: ChatMessage[],
    signal: AbortSignal,
    options: CompletionOptions,
  ): Promise<ChatMessage | ChatMessage[]> {
    signal.throwIfAborted();
    if (!this.isOSeriesOrGpt5Model(options.model)) {
      return { role: "assistant", content: "" };
    }

    const body = this._convertArgsResponses(options, messages);

    const response = await this.fetch(this._getEndpoint("responses"), {
      method: "POST",
      headers: this._getHeaders(),
      body: JSON.stringify({
        ...body,
        stream: false,
        ...this.extraBodyProperties(),
      }),
      signal,
    });

    signal.throwIfAborted();
    if (response.status === 499) {
      return { role: "assistant", content: "" };
    }

    const data = await readResponseJson<OpenAIResponse>(response, signal);
    if (data.status === "failed" || data.status === "cancelled") {
      throw new PublicError("The provider did not complete the response.");
    }
    if (
      !data.status &&
      !Array.isArray(data.output) &&
      typeof data.output_text !== "string"
    ) {
      throw new PublicError("The provider returned no response items.");
    }
    const msg = fromResponsesChunk(data);
    if (msg) return msg;
    return { role: "assistant", content: "" };
  }

  protected async *_streamFim(
    prefix: string,
    suffix: string,
    signal: AbortSignal,
    options: CompletionOptions,
  ): AsyncGenerator<string> {
    const endpoint = new URL("fim/completions", this.apiBase);
    const resp = await this.fetch(endpoint, {
      method: "POST",
      body: JSON.stringify({
        model: options.model,
        prompt: prefix,
        suffix,
        max_tokens: options.maxTokens,
        temperature: options.temperature,
        top_p: options.topP,
        frequency_penalty: options.frequencyPenalty,
        presence_penalty: options.presencePenalty,
        stop: options.stop,
        stream: true,
        ...this.extraBodyProperties(),
      }),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": this.apiKey ?? "",
        Authorization: `Bearer ${this.apiKey}`,
      },
      signal,
    });
    for await (const chunk of responseEvents<{
      choices?: { delta?: { content?: string } }[];
    }>(resp, signal)) {
      const text = chunk.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }

  async listModels(): Promise<string[]> {
    const response = await this.fetch(this._getEndpoint("models"), {
      method: "GET",
      headers: this._getHeaders(),
    });

    const data = await response.json();
    return data.data.map((m: any) => m.id);
  }

  private _getEmbedEndpoint() {
    if (!this.apiBase) {
      throw new Error(
        "No API base URL provided. Please set the 'apiBase' option in config.json",
      );
    }

    if (this.apiType === "azure") {
      return new URL(
        `openai/deployments/${this.deployment}/embeddings?api-version=${this.apiVersion}`,
        this.apiBase,
      );
    }
    return new URL("embeddings", this.apiBase);
  }

  protected async _embed(chunks: string[]): Promise<number[][]> {
    const resp = await this.fetch(this._getEmbedEndpoint(), {
      method: "POST",
      body: JSON.stringify({
        input: chunks,
        model: this.model,
        ...this.extraBodyProperties(),
      }),
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "api-key": this.apiKey ?? "", // For Azure
      },
    });

    if (!resp.ok) {
      throw new Error(await resp.text());
    }

    const data = (await resp.json()) as any;
    return data.data.map((result: { embedding: number[] }) => result.embedding);
  }
}

export default OpenAI;
