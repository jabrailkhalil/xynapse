import { streamResponse } from "@xynapse/fetch";
import { OpenAI } from "openai/index";
import {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionContentPartImage,
  ChatCompletionCreateParams,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  Completion,
  CompletionCreateParamsNonStreaming,
  CompletionCreateParamsStreaming,
  CompletionUsage,
  CreateEmbeddingResponse,
  EmbeddingCreateParams,
  Model,
} from "openai/resources/index";

import { v4 as uuidv4 } from "uuid";
import { GeminiConfig } from "../types.js";
import {
  chatChunk,
  chatChunkFromDelta,
  customFetch,
  embedding,
  usageChatChunk,
} from "../util.js";
import {
  convertOpenAIToolToGeminiFunction,
  GeminiChatContent,
  GeminiChatContentPart,
  GeminiChatResponse,
  GeminiToolFunctionDeclaration,
} from "../util/gemini-types.js";
import { safeParseArgs } from "../util/parseArgs.js";
import {
  BaseLlmApi,
  CreateRerankResponse,
  FimCreateParamsStreaming,
  RerankCreateParams,
} from "./base.js";

type GeminiDelta = ChatCompletionChunk.Choice.Delta & {
  reasoning_content?: string;
};

type GeminiPart = GeminiChatContentPart & {
  thought?: boolean;
  thoughtSignature?: string;
};

function geminiFinishReason(
  reason: string | undefined,
  usedTools: boolean,
): ChatCompletionChunk.Choice["finish_reason"] {
  switch (reason) {
    case "STOP":
      return usedTools ? "tool_calls" : "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "LANGUAGE":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
    case "IMAGE_SAFETY":
    case "IMAGE_PROHIBITED_CONTENT":
    case "IMAGE_RECITATION":
    case "ESCALATION":
    case "PUP_LIMITED_DISABLED":
      return "content_filter";
    default:
      return null;
  }
}

// streamGenerateContent sends a JSON array. A network chunk can end inside
// a string or nested array, or contain several complete response objects.
async function* geminiFrames(response: Response) {
  let frame = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for await (const chunk of streamResponse(response)) {
    for (const char of chunk) {
      if (!depth && /[\s\[\],]/.test(char)) continue;
      frame += char;
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') {
        quoted = true;
      } else if (char === "{") {
        depth++;
      } else if (char === "}" && --depth === 0) {
        yield JSON.parse(frame) as GeminiChatResponse;
        frame = "";
      }
    }
  }
  if (frame) throw new Error("Incomplete Gemini response");
}

interface GeminiToolCall
  extends OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall {
  extra_content?: {
    google?: {
      thought_signature?: string;
    };
  };
}

interface GeminiToolDelta
  extends OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta {
  extra_content?: {
    google?: {
      thought_signature?: string;
    };
  };
}

export class GeminiApi implements BaseLlmApi {
  apiBase: string = "https://generativelanguage.googleapis.com/v1beta/";

  static maxStopSequences = 5;

  constructor(protected config: GeminiConfig) {
    this.apiBase = config.apiBase ?? this.apiBase;
  }

  private _convertMessages(
    msgs: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  ): any[] {
    return msgs.map((m) => ({
      role: m.role === "assistant" ? "CHATBOT" : "USER",
      message: m.content,
    }));
  }

  private _oaiPartToGeminiPart(
    part:
      | OpenAI.Chat.Completions.ChatCompletionContentPart
      | OpenAI.Chat.Completions.ChatCompletionContentPartRefusal,
  ): GeminiChatContentPart {
    switch (part.type) {
      case "refusal":
        return {
          text: part.refusal,
        };
      case "text":
        return {
          text: part.text,
        };
      case "input_audio":
        throw new Error("Unsupported part type: input_audio");
      case "image_url":
      default:
        return {
          inlineData: {
            mimeType: "image/jpeg",
            data: (part as ChatCompletionContentPartImage).image_url?.url.split(
              ",",
            )[1],
          },
        };
    }
  }

  public _convertBody(
    oaiBody: ChatCompletionCreateParams,
    url: string,
    includeToolCallIds: boolean,
    overrideIsV1?: boolean,
  ) {
    const generationConfig: any = {};

    if (oaiBody.top_p) {
      generationConfig.topP = oaiBody.top_p;
    }
    if (oaiBody.temperature !== undefined && oaiBody.temperature !== null) {
      generationConfig.temperature = oaiBody.temperature;
    }
    if (oaiBody.max_tokens) {
      generationConfig.maxOutputTokens = oaiBody.max_tokens;
    }
    if (oaiBody.stop) {
      const stop = Array.isArray(oaiBody.stop) ? oaiBody.stop : [oaiBody.stop];
      generationConfig.stopSequences = stop.filter((x) => x.trim() !== "");
    }

    const isV1API = overrideIsV1 ?? url.includes("/v1/");

    const toolCallIdToNameMap = new Map<string, string>();
    oaiBody.messages.forEach((msg) => {
      if (msg.role === "assistant" && msg.tool_calls) {
        msg.tool_calls.forEach((call) => {
          // Type guard for function tool calls
          if (call.type === "function" && "function" in call) {
            toolCallIdToNameMap.set(call.id, call.function.name);
          }
        });
      }
    });

    const contents: (GeminiChatContent | null)[] = oaiBody.messages
      .map((msg) => {
        if (msg.role === "system" && !isV1API) {
          return null; // Don't include system message in contents
        }

        if (msg.role === "assistant" && msg.tool_calls?.length) {
          for (const toolCall of msg.tool_calls) {
            // Type guard for function tool calls
            if (toolCall.type === "function" && "function" in toolCall) {
              toolCallIdToNameMap.set(toolCall.id, toolCall.function.name);
            }
          }

          return {
            role: "model" as const,
            parts: (msg.tool_calls as GeminiToolCall[]).map(
              (toolCall, index) => {
                if (toolCall.type === "function" && "function" in toolCall) {
                  let thoughtSignature: string | undefined;
                  if (index === 0) {
                    const rawSignature =
                      toolCall?.extra_content?.google?.thought_signature;

                    if (
                      typeof rawSignature === "string" &&
                      rawSignature.length > 0
                    ) {
                      thoughtSignature = rawSignature;
                    } else {
                      // Fallback per https://ai.google.dev/gemini-api/docs/thought-signatures
                      // for histories that were not generated by Gemini or are missing signatures.
                      thoughtSignature = "skip_thought_signature_validator";
                    }
                  }

                  return {
                    functionCall: {
                      id: includeToolCallIds ? toolCall.id : undefined,
                      name: toolCall.function.name,
                      args: safeParseArgs(
                        toolCall.function.arguments,
                        `Call: ${toolCall.function.name} ${toolCall.id}`,
                      ),
                    },
                    ...(thoughtSignature && { thoughtSignature }),
                  };
                }
                throw new Error(
                  `Unsupported tool call type in Gemini: ${toolCall.type}`,
                );
              },
            ),
          };
        }

        if (msg.role === "tool") {
          const functionName = toolCallIdToNameMap.get(msg.tool_call_id);
          return {
            role: "user" as const,
            parts: [
              {
                functionResponse: {
                  id: includeToolCallIds ? msg.tool_call_id : undefined,
                  name: functionName ?? "unknown",
                  response: {
                    content:
                      typeof msg.content === "string"
                        ? msg.content
                        : msg.content.map((part) => part.text).join(""),
                  },
                },
              },
            ],
          };
        }

        if (!msg.content) {
          return null;
        }

        return {
          role:
            msg.role === "assistant" ? ("model" as const) : ("user" as const),
          parts:
            typeof msg.content === "string"
              ? [{ text: msg.content }]
              : msg.content.map(this._oaiPartToGeminiPart),
        };
      })
      .filter((c) => c !== null);

    const sysMsg = oaiBody.messages.find((msg) => msg.role === "system");
    const finalBody: any = {
      generationConfig,
      contents,
      // if there is a system message, reformat it for Gemini API
      ...(sysMsg &&
        !isV1API && {
          systemInstruction: { parts: [{ text: sysMsg.content }] },
        }),
    };

    if (!isV1API) {
      // Convert and add tools if present
      if (oaiBody.tools?.length) {
        // Choosing to map all tools to the functionDeclarations of one tool
        // Rather than map each tool to its own tool + functionDeclaration
        // Same difference
        const functions: GeminiToolFunctionDeclaration[] = [];
        oaiBody.tools.forEach((tool) => {
          try {
            functions.push(convertOpenAIToolToGeminiFunction(tool));
          } catch (e) {
            console.warn(
              `Failed to convert tool to gemini function definition. Skipping: ${JSON.stringify(tool, null, 2)}`,
            );
          }
        });

        if (functions.length) {
          finalBody.tools = [
            {
              functionDeclarations: functions,
            },
          ];
        }
      }
    }

    return finalBody;
  }

  async chatCompletionNonStream(
    body: ChatCompletionCreateParamsNonStreaming,
    signal: AbortSignal,
  ): Promise<ChatCompletion> {
    let completion = "";
    let reasoning = "";
    const toolCalls: GeminiToolCall[] = [];
    let finishReason: ChatCompletionChunk.Choice["finish_reason"] = null;
    let usage: CompletionUsage | undefined;
    for await (const chunk of this.chatCompletionStream(
      {
        ...body,
        stream: true,
      },
      signal,
    )) {
      const choice = chunk.choices[0];
      if (choice) {
        const delta: GeminiDelta = choice.delta;
        completion += delta.content ?? "";
        reasoning += delta.reasoning_content ?? "";
        for (const call of delta.tool_calls ?? []) {
          // Gemini sends complete function calls, including any thought signature.
          if (call.id && call.function?.name) {
            toolCalls.push({
              ...call,
              id: call.id,
              type: "function",
              function: {
                name: call.function.name,
                arguments: call.function.arguments ?? "{}",
              },
            });
          }
        }
        finishReason = choice.finish_reason ?? finishReason;
      }
      if (chunk.usage) {
        usage = chunk.usage;
      }
    }
    return {
      id: "",
      object: "chat.completion",
      model: body.model,
      created: Date.now(),
      choices: [
        {
          index: 0,
          logprobs: null,
          // The SDK excludes null for non-streamed completions. Preserve a
          // missing Gemini status so consumers can still read partial text.
          finish_reason: finishReason as ChatCompletion.Choice["finish_reason"],
          message: {
            role: "assistant",
            content: completion,
            ...(reasoning && { reasoning_content: reasoning }),
            ...(toolCalls.length && { tool_calls: toolCalls }),
            refusal: null,
          },
        },
      ],
      usage,
    };
  }

  async *handleStreamResponse(response: Response, model: string) {
    let usage: CompletionUsage | undefined;
    let toolIndex = 0;
    for await (const data of geminiFrames(response)) {
      if ("error" in data) {
        throw new Error(data.error.message);
      }

      if (data.usageMetadata) {
        const counts: typeof data.usageMetadata & {
          thoughtsTokenCount?: number;
          toolUsePromptTokenCount?: number;
        } = data.usageMetadata;
        const prompt =
          counts.promptTokenCount + (counts.toolUsePromptTokenCount ?? 0);
        const completion =
          counts.candidatesTokenCount + (counts.thoughtsTokenCount ?? 0);
        if (Number.isFinite(prompt) && Number.isFinite(completion)) {
          usage = {
            prompt_tokens: prompt,
            completion_tokens: completion,
            total_tokens: counts.totalTokenCount ?? prompt + completion,
            ...(counts.thoughtsTokenCount !== undefined && {
              completion_tokens_details: {
                reasoning_tokens: counts.thoughtsTokenCount,
              },
            }),
          };
        }
      }

      const candidate = data.candidates?.[0];
      const parts: GeminiPart[] = candidate?.content?.parts ?? [];
      for (const part of parts) {
        const thoughtSignature = part.thoughtSignature;
        if ("text" in part) {
          if (thoughtSignature) {
            yield chatChunkFromDelta({
              model,
              delta: {
                role: "assistant",
                extra_content: {
                  google: { thought_signature: thoughtSignature },
                },
              } as GeminiToolDelta,
            });
          }
          if (part.thought) {
            const delta: GeminiDelta = {
              role: "assistant",
              reasoning_content: part.text,
            };
            yield chatChunkFromDelta({ model, delta });
          } else {
            yield chatChunk({ model, content: part.text });
          }
        } else if ("functionCall" in part) {
          yield chatChunkFromDelta({
            model,
            delta: {
              tool_calls: [
                {
                  index: toolIndex++,
                  id: part.functionCall.id ?? uuidv4(),
                  type: "function",
                  function: {
                    name: part.functionCall.name,
                    arguments: JSON.stringify(part.functionCall.args),
                  },
                  ...(thoughtSignature && {
                    extra_content: {
                      google: { thought_signature: thoughtSignature },
                    },
                  }),
                },
              ],
            },
          });
        }
      }

      // A terminal frame can contain no parts, particularly at the token limit.
      const blocked = data.promptFeedback?.blockReason;
      const finishReason =
        blocked && blocked !== "BLOCK_REASON_UNSPECIFIED"
          ? "content_filter"
          : geminiFinishReason(candidate?.finishReason, toolIndex > 0);
      if (finishReason) {
        yield chatChunkFromDelta({
          model,
          delta: {},
          finish_reason: finishReason,
        });
      }
    }

    if (usage) {
      yield usageChatChunk({ model, usage });
    }
  }

  async *chatCompletionStream(
    body: ChatCompletionCreateParamsStreaming,
    signal: AbortSignal,
  ): AsyncGenerator<ChatCompletionChunk> {
    const apiURL = new URL(
      `models/${body.model}:streamGenerateContent?key=${this.config.apiKey}`,
      this.apiBase,
    ).toString();
    const convertedBody = this._convertBody(body, apiURL, true);
    const resp = await customFetch(this.config.requestOptions)(apiURL, {
      method: "POST",
      body: JSON.stringify(convertedBody),
      signal,
    });
    yield* this.handleStreamResponse(resp, body.model);
  }
  completionNonStream(
    body: CompletionCreateParamsNonStreaming,
  ): Promise<Completion> {
    throw new Error("Method not implemented.");
  }
  completionStream(
    body: CompletionCreateParamsStreaming,
  ): AsyncGenerator<Completion> {
    throw new Error("Method not implemented.");
  }
  fimStream(
    body: FimCreateParamsStreaming,
  ): AsyncGenerator<ChatCompletionChunk> {
    throw new Error("Method not implemented.");
  }
  async rerank(body: RerankCreateParams): Promise<CreateRerankResponse> {
    throw new Error("Method not implemented.");
  }

  async embed(body: EmbeddingCreateParams): Promise<CreateEmbeddingResponse> {
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    const response = await customFetch(this.config.requestOptions)(
      new URL(`${body.model}:batchEmbedContents`, this.apiBase),
      {
        method: "POST",
        body: JSON.stringify({
          requests: inputs.map((input) => ({
            model: body.model,
            content: {
              role: "user",
              parts: [{ text: input }],
            },
          })),
        }),
        headers: {
          // eslint-disable-next-line @typescript-eslint/naming-convention
          "x-goog-api-key": this.config.apiKey,
          // eslint-disable-next-line @typescript-eslint/naming-convention
          "Content-Type": "application/json",
        },
      },
    );

    const data = (await response.json()) as any;
    return embedding({
      model: body.model,
      usage: {
        total_tokens: data.total_tokens,
        prompt_tokens: data.prompt_tokens,
      },
      data: data.batchEmbedContents.map((embedding: any) => embedding.values),
    });
  }

  list(): Promise<Model[]> {
    throw new Error("Method not implemented.");
  }
}
