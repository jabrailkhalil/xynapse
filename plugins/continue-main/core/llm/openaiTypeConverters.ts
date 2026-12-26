import { FimCreateParamsStreaming } from "@xynapse/openai-adapters/dist/apis/base";
import {
  ChatCompletion,
  ChatCompletionAssistantMessageParam,
  ChatCompletionChunk,
  ChatCompletionCreateParams,
  ChatCompletionMessage,
  ChatCompletionMessageParam,
  CompletionCreateParams,
} from "openai/resources/index";
import type {
  EasyInputMessage,
  Response as OpenAIResponse,
  ResponseFunctionToolCall,
  ResponseInput,
  ResponseInputItem,
  ResponseInputMessageContentList,
  ResponseOutputMessage,
  ResponseOutputText,
  ResponseReasoningItem,
  ResponseReasoningSummaryTextDeltaEvent,
  ResponseReasoningSummaryTextDoneEvent,
  ResponseReasoningTextDeltaEvent,
  ResponseReasoningTextDoneEvent,
  ResponseStreamEvent,
  ResponseTextDeltaEvent,
} from "openai/resources/responses/responses.mjs";

import {
  AssistantChatMessage,
  ChatMessage,
  CompletionOptions,
  MessageContent,
  MessagePart,
  TextMessagePart,
  ThinkingChatMessage,
  ToolCallDelta,
  Usage,
} from "..";

function appendReasoningFieldsIfSupported(
  msg: ChatCompletionAssistantMessageParam & {
    reasoning?: string;
    reasoning_details?: any[];
  },
  options: CompletionOptions,
  prevMessage?: ChatMessage,
  providerFlags?: {
    includeReasoningField?: boolean;
    includeReasoningDetailsField?: boolean;
  },
) {
  if (!prevMessage || prevMessage.role !== "thinking") return;

  const includeReasoning = !!providerFlags?.includeReasoningField;
  const includeReasoningDetails = !!providerFlags?.includeReasoningDetailsField;
  if (!includeReasoning && !includeReasoningDetails) return;

  const reasoningDetailsValue =
    prevMessage.reasoning_details ||
    (prevMessage.signature
      ? [{ signature: prevMessage.signature }]
      : undefined);

  if (includeReasoningDetails && reasoningDetailsValue) {
    msg.reasoning_details = reasoningDetailsValue || [];
  }
  if (includeReasoning) {
    msg.reasoning = prevMessage.content as string;
  }
}

export function toChatMessage(
  message: ChatMessage,
  options: CompletionOptions,
  prevMessage?: ChatMessage,
  providerFlags?: {
    includeReasoningField?: boolean;
    includeReasoningDetailsField?: boolean;
  },
): ChatCompletionMessageParam | null {
  if (message.role === "tool") {
    return {
      role: "tool",
      content: message.content,
      tool_call_id: message.toolCallId,
    };
  }
  if (message.role === "system") {
    return {
      role: "system",
      content: message.content,
    };
  }
  if (message.role === "thinking") {
    // Return null - thinking messages are merged into following assistant messages
    return null;
  }

  if (message.role === "assistant") {
    // Base assistant message
    const msg: ChatCompletionAssistantMessageParam & {
      reasoning?: string;
      reasoning_details?: {
        [key: string]: any;
        signature?: string | undefined;
      }[];
    } = {
      role: "assistant",
      content:
        typeof message.content === "string"
          ? message.content || " " // LM Studio (and other providers) don't accept empty content
          : message.content
              .filter((part) => part.type === "text")
              .map((part) => part as TextMessagePart),
    };

    // Add tool calls if present
    if (message.toolCalls) {
      msg.tool_calls = message.toolCalls.map((toolCall) => ({
        id: toolCall.id!,
        type: toolCall.type!,
        function: {
          name: toolCall.function?.name!,
          arguments: toolCall.function?.arguments || "{}",
        },
      }));
    }

    // Preserving reasoning blocks
    appendReasoningFieldsIfSupported(
      msg as any,
      options,
      prevMessage,
      providerFlags,
    );

    return msg as ChatCompletionMessageParam;
  } else {
    if (typeof message.content === "string") {
      return {
        role: "user",
        content: message.content ?? " ", // LM Studio (and other providers) don't accept empty content
      };
    }

    // If no multi-media is in the message, just send as text
    // for compatibility with OpenAI-"compatible" servers
    // that don't support multi-media format
    return {
      role: "user",
      content: message.content.some((item) => item.type !== "text")
        ? message.content.map((part) => {
            if (part.type === "imageUrl") {
              return {
                type: "image_url" as const,
                image_url: {
                  url: part.imageUrl.url,
                  detail: "auto" as const,
                },
              };
            }
            return part;
          })
        : message.content
            .map((item) => (item as TextMessagePart).text)
            .join("") || " ",
    };
  }
}

export function toChatBody(
  messages: ChatMessage[],
  options: CompletionOptions,
  providerFlags?: {
    includeReasoningField?: boolean;
    includeReasoningDetailsField?: boolean;
  },
): ChatCompletionCreateParams {
  const params: ChatCompletionCreateParams = {
    messages: messages
      .map((m, index) =>
        toChatMessage(m, options, messages[index - 1], providerFlags),
      )
      .filter((m) => m !== null) as ChatCompletionMessageParam[],
    model: options.model,
    max_tokens: options.maxTokens,
    temperature: options.temperature,
    top_p: options.topP,
    frequency_penalty: options.frequencyPenalty,
    presence_penalty: options.presencePenalty,
    stream: options.stream ?? true,
    stop: options.stop,
    prediction: options.prediction,
    tool_choice: options.toolChoice,
  };

  if (options.tools?.length) {
    params.tools = options.tools
      .filter((tool) => !tool.type || tool.type === "function")
      .map((tool) => ({
        type: tool.type,
        function: {
          name: tool.function.name,
          description: tool.function.description,
          parameters: tool.function.parameters,
          strict: tool.function.strict,
        },
      }));
  }

  return params;
}

export function toCompleteBody(
  prompt: string,
  options: CompletionOptions,
): CompletionCreateParams {
  return {
    prompt,
    model: options.model,
    max_tokens: options.maxTokens,
    temperature: options.temperature,
    top_p: options.topP,
    frequency_penalty: options.frequencyPenalty,
    presence_penalty: options.presencePenalty,
    stream: options.stream ?? true,
    stop: options.stop,
  };
}

export function toFimBody(
  prefix: string,
  suffix: string,
  options: CompletionOptions,
): FimCreateParamsStreaming {
  return {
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
  } as any;
}

type ReasoningFields = {
  reasoning?: string;
  reasoning_content?: string;
  reasoning_details?: ThinkingChatMessage["reasoning_details"];
};
type AssistantPayload = (
  | ChatCompletionMessage
  | ChatCompletionChunk.Choice.Delta
) &
  ReasoningFields;

function reasoningMessage(
  value?: AssistantPayload,
): ThinkingChatMessage | undefined {
  const content = value?.reasoning_content || value?.reasoning || "";
  const details = value?.reasoning_details;
  if (!content && !details?.length) return;
  return {
    role: "thinking",
    content,
    ...(details?.length && { reasoning_details: details }),
    ...(details?.[0]?.signature && { signature: details[0].signature }),
  };
}

function assistantMessage(
  value: AssistantPayload | undefined,
  finishReason: string | null | undefined,
  usage: Usage | undefined,
): AssistantChatMessage {
  const reason = value?.refusal ? "refusal" : finishReason;
  const message: AssistantChatMessage = {
    role: "assistant",
    content: value?.refusal || value?.content || "",
    metadata: reason ? { finishReason: reason } : undefined,
    usage,
  };
  if (!value?.refusal && value?.tool_calls?.length) {
    const toolCalls: ToolCallDelta[] = [];
    for (const call of value.tool_calls) {
      // Streaming argument fragments can omit id, name and type.
      if (call.type && call.type !== "function") continue;
      toolCalls.push({
        id: call.id,
        type: "function",
        function: {
          name: call.function?.name,
          arguments: call.function?.arguments,
        },
      });
    }
    if (toolCalls.length) message.toolCalls = toolCalls;
  }
  return message;
}

export function fromChatResponse(response: ChatCompletion): ChatMessage[] {
  const { message, finish_reason } = response.choices[0];
  const reasoning = reasoningMessage(message);
  const assistant = assistantMessage(
    message,
    finish_reason,
    fromChatUsage(response.usage),
  );
  return reasoning ? [reasoning, assistant] : [assistant];
}

function fromChatUsage(
  rawUsage: ChatCompletionChunk["usage"],
): Usage | undefined {
  return rawUsage
    ? {
        promptTokens: rawUsage.prompt_tokens,
        completionTokens: rawUsage.completion_tokens,
        promptTokensDetails: rawUsage.prompt_tokens_details
          ? { cachedTokens: rawUsage.prompt_tokens_details.cached_tokens }
          : undefined,
        completionTokensDetails: rawUsage.completion_tokens_details
          ? {
              acceptedPredictionTokens:
                rawUsage.completion_tokens_details.accepted_prediction_tokens,
              reasoningTokens:
                rawUsage.completion_tokens_details.reasoning_tokens,
              rejectedPredictionTokens:
                rawUsage.completion_tokens_details.rejected_prediction_tokens,
            }
          : undefined,
      }
    : undefined;
}

export function fromChatCompletionChunk(
  chunk: ChatCompletionChunk,
): ChatMessage | undefined {
  const choice = chunk.choices?.[0];
  const message = assistantMessage(
    choice?.delta,
    choice?.finish_reason,
    fromChatUsage(chunk.usage),
  );
  if (message.content || message.toolCalls) return message;

  const reasoning = reasoningMessage(choice?.delta);
  if (reasoning) {
    return { ...reasoning, usage: message.usage, metadata: message.metadata };
  }
  if (message.metadata || message.usage) return message;
}

/** Preserve both roles when a compatible server combines them in one delta. */
export function* chatCompletionMessages(
  chunk: ChatCompletionChunk,
): Generator<ChatMessage> {
  const message = fromChatCompletionChunk(chunk);
  if (!message) return;
  if (message.role === "assistant") {
    const reasoning = reasoningMessage(chunk.choices?.[0]?.delta);
    if (reasoning) yield reasoning;
  }
  yield message;
}

/**
 * Scope tool identifiers to one response. OpenAI-compatible servers may
 * send the id only on the first fragment and interleave subsequent deltas.
 * The UI indexes calls by id and must never guess between multiple tools.
 */
export function createChatCompletionConverter() {
  const ids = new Map<number, string>();
  const indices = new Map<string, number>();
  const known = new Set<string>();

  return function* convert(chunk: ChatCompletionChunk): Generator<ChatMessage> {
    const choice = chunk.choices?.[0];
    const calls = choice?.delta?.tool_calls;
    if (!calls?.length) {
      yield* chatCompletionMessages(chunk);
      return;
    }
    if (chunk.choices.length !== 1)
      throw new Error("Ambiguous tool calls across completion choices");
    const normalized = calls.map((call) => {
      const { index } = call;
      if (index != null && (!Number.isSafeInteger(index) || index < 0))
        throw new Error("Invalid tool call index");
      const id =
        call.id ||
        (index != null
          ? ids.get(index)
          : known.size === 1 && calls.length === 1
            ? known.values().next().value
            : undefined);
      if (typeof id !== "string" || !id.trim())
        throw new Error("Tool call fragment has no matching identifier");
      if (index != null) {
        if (
          (ids.has(index) && ids.get(index) !== id) ||
          (indices.has(id) && indices.get(id) !== index)
        )
          throw new Error("Inconsistent tool call identifiers");
        ids.set(index, id);
        indices.set(id, index);
      }
      known.add(id);
      return { ...call, id };
    });
    yield* chatCompletionMessages({
      ...chunk,
      choices: [
        { ...choice, delta: { ...choice.delta, tool_calls: normalized } },
      ],
    });
  };
}

function handleTextDeltaEvent(
  e: ResponseTextDeltaEvent,
): ChatMessage | undefined {
  return e.delta ? { role: "assistant", content: e.delta } : undefined;
}

function handleFunctionCallArgsDelta(e: any): ChatMessage | undefined {
  const ev: any = e as any;
  const item = ev.item || {};
  const name = item && typeof item.name === "string" ? item.name : undefined;
  const argDelta =
    typeof ev.delta === "string"
      ? ev.delta
      : (ev.delta?.arguments ?? ev.arguments);
  if (typeof argDelta === "string" && argDelta.length > 0) {
    const call_id =
      (item?.call_id as string | undefined) ||
      (item?.id as string | undefined) ||
      "";
    const toolCalls: ToolCallDelta[] = [
      {
        id: call_id,
        type: "function",
        function: { name: name || "", arguments: argDelta },
      },
    ];
    const assistant: AssistantChatMessage = {
      role: "assistant",
      content: "",
      toolCalls,
    };
    return assistant;
  }
  return undefined;
}

function handleOutputItemAdded(
  e: ResponseStreamEvent,
): ChatMessage | undefined {
  const item = (e as any).item as {
    type?: string;
    id?: string;
    name?: string;
    arguments?: string;
    call_id?: string;
    summary?: Array<{ type: string; text: string }>;
    encrypted_content?: string;
  };
  if (!item || !item.type) return undefined;
  if (item.type === "reasoning") {
    const details: Array<{ [k: string]: unknown }> = [];
    if (item.id) details.push({ type: "reasoning_id", id: item.id });
    if (typeof item.encrypted_content === "string" && item.encrypted_content) {
      details.push({
        type: "encrypted_content",
        encrypted_content: item.encrypted_content,
      });
    }
    if (Array.isArray(item.summary)) {
      for (const part of item.summary) {
        if (part?.type === "summary_text" && typeof part.text === "string") {
          details.push({ type: "summary_text", text: part.text });
        }
      }
    }
    const thinking: ThinkingChatMessage = {
      role: "thinking",
      content: "",
      reasoning_details: details,
      metadata: {
        reasoningId: item.id as string,
        encrypted_content: item.encrypted_content as string | undefined,
      },
    };
    return thinking;
  }
  if (item.type === "message" && typeof item.id === "string") {
    return {
      role: "assistant",
      content: "",
      metadata: { responsesOutputItemId: item.id },
    };
  }
  if (item.type === "function_call" && typeof item.id === "string") {
    const name = item.name as string | undefined;
    const args = typeof item.arguments === "string" ? item.arguments : "";
    const call_id = item.call_id as string | undefined;
    const toolCalls: ToolCallDelta[] = name
      ? [
          {
            id: call_id || (item.id as string),
            type: "function",
            function: { name, arguments: args },
          },
        ]
      : [];
    const assistant: AssistantChatMessage = {
      role: "assistant",
      content: "",
      toolCalls,
      metadata: { responsesOutputItemId: item.id as string },
    };
    return assistant;
  }
  return undefined;
}

function handleReasoningSummaryDelta(
  e: ResponseReasoningSummaryTextDeltaEvent,
): ChatMessage | undefined {
  const details: Array<{ [k: string]: unknown }> = [
    { type: "summary_text", text: e.delta },
  ];
  if ((e as any).item_id)
    details.push({ type: "reasoning_id", id: (e as any).item_id });
  const thinking: ThinkingChatMessage = {
    role: "thinking",
    content: e.delta,
    reasoning_details: details,
  };
  return thinking;
}

function handleReasoningSummaryDone(
  e: ResponseReasoningSummaryTextDoneEvent,
): ChatMessage | undefined {
  const details: Array<{ [k: string]: unknown }> = [];
  if (e.text) details.push({ type: "summary_text", text: e.text });
  if ((e as any).item_id)
    details.push({ type: "reasoning_id", id: (e as any).item_id });
  const thinking: ThinkingChatMessage = {
    role: "thinking",
    content: e.text,
    reasoning_details: details,
  };
  return thinking;
}

function handleReasoningTextDelta(
  e: ResponseReasoningTextDeltaEvent,
): ChatMessage | undefined {
  const details: Array<{ [k: string]: unknown }> = [
    { type: "reasoning_text", text: e.delta },
  ];
  if ((e as any).item_id)
    details.push({ type: "reasoning_id", id: (e as any).item_id });
  const thinking: ThinkingChatMessage = {
    role: "thinking",
    content: e.delta,
    reasoning_details: details,
  };
  return thinking;
}

function handleReasoningTextDone(
  e: ResponseReasoningTextDoneEvent,
): ChatMessage | undefined {
  const details: Array<{ [k: string]: unknown }> = [];
  if (e.text) details.push({ type: "reasoning_text", text: e.text });
  if ((e as any).item_id)
    details.push({ type: "reasoning_id", id: (e as any).item_id });
  const thinking: ThinkingChatMessage = {
    role: "thinking",
    content: e.text,
    reasoning_details: details,
  };
  return thinking;
}

function handleResponsesStreamEvent(
  e: ResponseStreamEvent,
): ChatMessage | undefined {
  const t = (e as any).type as string;
  if (
    t === "response.completed" ||
    t === "response.incomplete" ||
    t === "response.failed"
  ) {
    return responsesCompletionMetadata(
      (e as any).response,
      t.slice("response.".length),
    );
  }
  if (t === "error") {
    throw new Error(
      `Responses API error: ${(e as any).message || "unknown error"}`,
    );
  }
  if (t === "response.refusal.delta" || t === "response.refusal.done") {
    return {
      role: "assistant",
      content: t === "response.refusal.delta" ? (e as any).delta || "" : "",
      metadata: { finishReason: "refusal" },
    };
  }
  if (t === "response.output_text.delta") {
    return handleTextDeltaEvent(e as ResponseTextDeltaEvent);
  }
  if (t === "response.output_text.done") {
    return undefined; // avoid duplicate final text
  }
  if (t === "response.function_call_arguments.delta") {
    return handleFunctionCallArgsDelta(e);
  }
  if (t === "response.function_call_arguments.done") {
    return undefined;
  }
  if (t === "response.output_item.added") {
    return handleOutputItemAdded(e);
  }
  if (t === "response.reasoning_summary_text.delta") {
    return handleReasoningSummaryDelta(
      e as ResponseReasoningSummaryTextDeltaEvent,
    );
  }
  if (t === "response.reasoning_summary_text.done") {
    return handleReasoningSummaryDone(
      e as ResponseReasoningSummaryTextDoneEvent,
    );
  }
  if (t === "response.reasoning_text.delta") {
    return handleReasoningTextDelta(e as ResponseReasoningTextDeltaEvent);
  }
  if (t === "response.reasoning_text.done") {
    return handleReasoningTextDone(e as ResponseReasoningTextDoneEvent);
  }
  return undefined;
}

function responseFinishReason(response: OpenAIResponse, status?: string) {
  if (status === "failed" || status === "cancelled") return "error";
  if (status === "incomplete") {
    const reason = response.incomplete_details?.reason;
    if (reason === "max_output_tokens") return "length";
    if (reason === "content_filter") return "content_filter";
    return "incomplete";
  }
  if (
    response.output?.some(
      (item) =>
        item.type === "message" &&
        Array.isArray(item.content) &&
        item.content.some((part) => part.type === "refusal"),
    )
  )
    return "refusal";
  if (status !== "completed") return;
  // Responses reports the request status separately from function calls.
  return response.output?.some((item) => item.type === "function_call")
    ? "tool_calls"
    : "stop";
}

function responsesCompletionMetadata(
  response: OpenAIResponse,
  status: string | undefined = response.status,
): AssistantChatMessage {
  const finishReason = responseFinishReason(response, status);
  const rawUsage = response.usage;
  return {
    role: "assistant",
    content: "",
    metadata: {
      finishReason,
      responseStatus: status,
      ...(response.error ? { responseError: response.error.message } : {}),
    },
    usage: rawUsage
      ? {
          promptTokens: rawUsage.input_tokens,
          completionTokens: rawUsage.output_tokens,
          promptTokensDetails: rawUsage.input_tokens_details
            ? { cachedTokens: rawUsage.input_tokens_details.cached_tokens }
            : undefined,
          completionTokensDetails: rawUsage.output_tokens_details
            ? {
                reasoningTokens:
                  rawUsage.output_tokens_details.reasoning_tokens,
              }
            : undefined,
        }
      : undefined,
  };
}

function handleResponsesFinal(
  resp: OpenAIResponse,
): ChatMessage | ChatMessage[] | undefined {
  const completion = responsesCompletionMetadata(resp);
  // Prefer structured output items when present
  if (Array.isArray(resp.output) && resp.output.length > 0) {
    const result: ChatMessage[] = [];
    for (const raw of resp.output as any[]) {
      const item = raw as any;
      if (!item || typeof item !== "object") continue;
      if (item.type === "reasoning") {
        const details: Array<{ [k: string]: unknown }> = [];
        if (typeof item.id === "string") {
          details.push({ type: "reasoning_id", id: item.id });
        }
        if (Array.isArray(item.summary)) {
          for (const s of item.summary) {
            if (s?.type === "summary_text" && typeof s.text === "string") {
              details.push({ type: "summary_text", text: s.text });
            }
          }
        }
        if (Array.isArray(item.content)) {
          for (const c of item.content) {
            if (c?.type === "reasoning_text" && typeof c.text === "string") {
              details.push({ type: "reasoning_text", text: c.text });
            }
          }
        }
        if (
          typeof item.encrypted_content === "string" &&
          item.encrypted_content
        ) {
          details.push({
            type: "encrypted_content",
            encrypted_content: item.encrypted_content,
          });
        }
        const thinking: ThinkingChatMessage = {
          role: "thinking",
          content: "",
          reasoning_details: details,
          metadata: {
            reasoningId: item.id as string,
            encrypted_content: item.encrypted_content as string | undefined,
          },
        };
        result.push(thinking);
        continue;
      }
      if (item.type === "message") {
        let text = "";
        if (Array.isArray(item.content)) {
          text = (item.content as any[])
            .map((part) => {
              if (
                part?.type === "refusal" &&
                typeof part.refusal === "string"
              ) {
                return part.refusal;
              }
              return typeof part?.text === "string" ? part.text : "";
            })
            .join("");
        } else if (typeof item.content === "string") {
          text = item.content;
        }
        const assistant: AssistantChatMessage = {
          role: "assistant",
          content: text || "",
          metadata:
            typeof item.id === "string"
              ? { responsesOutputItemId: item.id }
              : undefined,
        };
        result.push(assistant);
        continue;
      }
      if (item.type === "function_call") {
        const name = item.name as string | undefined;
        const args =
          typeof item.arguments === "string"
            ? item.arguments
            : JSON.stringify(item.arguments ?? "");
        const call_id =
          (item.call_id as string | undefined) ||
          (item.id as string | undefined) ||
          "";
        const toolCalls: ToolCallDelta[] = name
          ? [
              {
                id: call_id,
                type: "function",
                function: { name, arguments: args || "" },
              },
            ]
          : [];
        const assistant: AssistantChatMessage = {
          role: "assistant",
          content: "",
          toolCalls,
          metadata:
            typeof item.id === "string"
              ? { responsesOutputItemId: item.id }
              : undefined,
        };
        result.push(assistant);
        continue;
      }
    }
    if (result.length > 0) return [...result, completion];
  }

  // Fallback to output_text when no structured output is present
  if (typeof resp.output_text === "string" && resp.output_text.length > 0) {
    return { ...completion, content: resp.output_text };
  }

  return completion;
}

export function fromResponsesChunk(
  event: ResponseStreamEvent | OpenAIResponse,
): ChatMessage | ChatMessage[] | undefined {
  if (typeof (event as any).type === "string") {
    return handleResponsesStreamEvent(event as ResponseStreamEvent);
  }
  return handleResponsesFinal(event as OpenAIResponse);
}

export function mergeReasoningDetails(
  existing: any[] | undefined,
  delta: any[] | undefined,
): any[] | undefined {
  if (!delta) return existing;
  if (!existing) return delta;

  const result = [...existing];

  for (const deltaItem of delta) {
    // Skip items without a type
    if (!deltaItem.type) {
      continue;
    }

    // Find existing item with the same type
    const existingIndex = result.findIndex(
      (item) => item.type === deltaItem.type,
    );

    if (existingIndex === -1) {
      // No existing item with this type, add new item
      result.push({ ...deltaItem });
    } else {
      // Merge with existing item of the same type
      const existingItem = result[existingIndex];

      for (const [key, value] of Object.entries(deltaItem)) {
        if (value === null || value === undefined) continue;

        if (key === "text" || key === "signature" || key === "summary") {
          // Concatenate text and signature fields
          existingItem[key] = (existingItem[key] || "") + value;
        } else if (key !== "type") {
          // Don't overwrite type
          // Overwrite other fields
          existingItem[key] = value;
        }
      }
    }
  }

  return result;
}

function getTextFromMessageContent(content: MessageContent): string {
  if (typeof content === "string") return content;
  return content
    .filter((p): p is TextMessagePart => p.type === "text")
    .map((p) => p.text)
    .join("");
}

function toResponseInputContentList(
  parts: MessagePart[],
): ResponseInputMessageContentList {
  const list: ResponseInputMessageContentList = [];
  for (const part of parts) {
    if (part.type === "text") {
      list.push({ type: "input_text", text: part.text });
    } else if (part.type === "imageUrl") {
      list.push({
        type: "input_image",
        image_url: part.imageUrl.url,
        detail: "auto",
      });
    }
  }
  return list;
}

export function toResponsesInput(messages: ChatMessage[]): ResponseInput {
  const input: ResponseInput = [];

  const pushMessage = (
    role: "user" | "assistant" | "system" | "developer",
    content: string | ResponseInputMessageContentList,
  ) => {
    const normalizedRole: "user" | "assistant" | "system" | "developer" =
      role === "system" ? "developer" : role;
    const easyMsg: EasyInputMessage = {
      role: normalizedRole,
      content,
      type: "message",
    };
    input.push(easyMsg as ResponseInputItem);
  };

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    switch (msg.role) {
      case "system": {
        const content = getTextFromMessageContent(msg.content);
        pushMessage("developer", content || "");
        break;
      }
      case "user": {
        if (typeof msg.content === "string") {
          pushMessage("user", msg.content);
        } else if (Array.isArray(msg.content)) {
          const parts = toResponseInputContentList(
            msg.content as MessagePart[],
          );
          pushMessage("user", parts.length ? parts : "");
        }
        break;
      }
      case "assistant": {
        const text = getTextFromMessageContent(msg.content);

        const respId = msg.metadata?.responsesOutputItemId as
          | string
          | undefined;
        if (msg.toolCalls?.length) {
          // A Chat Completions message may contain both prose and several
          // calls, while Responses represents each as a separate input item.
          if (text) pushMessage("assistant", text);
          for (const [index, call] of msg.toolCalls.entries()) {
            const id = index === 0 ? respId : undefined;
            const callId = call.id || id;
            if (!callId || !call.function?.name) continue;
            const item: ResponseFunctionToolCall = {
              ...(id && { id }),
              type: "function_call",
              name: call.function.name,
              arguments: call.function.arguments ?? "{}",
              call_id: callId,
            };
            input.push(item);
          }
        } else if (respId) {
          // Emit full assistant output message item
          const outputMessageItem: ResponseOutputMessage = {
            id: respId,
            role: "assistant",
            type: "message",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: text || "",
                annotations: [],
              } satisfies ResponseOutputText,
            ],
          };
          input.push(outputMessageItem);
        } else {
          // Fallback to EasyInput assistant message
          pushMessage("assistant", text || "");
        }
        break;
      }
      case "tool": {
        const call_id = msg.toolCallId;
        const output =
          typeof msg.content === "string"
            ? msg.content
            : JSON.stringify(msg.content);
        const functionCallOutput: ResponseInputItem = {
          type: "function_call_output",
          call_id,
          output,
        } as ResponseInputItem;
        input.push(functionCallOutput);
        break;
      }
      case "thinking": {
        const details = (msg as ThinkingChatMessage).reasoning_details ?? [];
        if (details.length) {
          let id: string | undefined;
          let summaryText = "";
          let encrypted: string | undefined;
          let reasoningText = "";
          for (const raw of details as Array<Record<string, unknown>>) {
            const d = raw as {
              type?: string;
              id?: string;
              text?: string;
              encrypted_content?: string;
            };
            if (d.type === "reasoning_id" && d.id) id = d.id;
            else if (d.type === "encrypted_content" && d.encrypted_content)
              encrypted = d.encrypted_content;
            else if (d.type === "summary_text" && typeof d.text === "string")
              summaryText += d.text;
            else if (d.type === "reasoning_text" && typeof d.text === "string")
              reasoningText += d.text;
          }
          if (id) {
            const reasoningItem: ResponseReasoningItem = {
              id,
              type: "reasoning",
              summary: [],
            } as ResponseReasoningItem;
            if (summaryText) {
              reasoningItem.summary = [
                { type: "summary_text", text: summaryText },
              ];
            }
            if (reasoningText) {
              reasoningItem.content = [
                { type: "reasoning_text", text: reasoningText },
              ];
            }
            if (encrypted) {
              reasoningItem.encrypted_content = encrypted;
            }
            input.push(reasoningItem as ResponseInputItem);
          }
        }
        break;
      }
    }
  }

  return input;
}

export type LlmApiRequestType =
  | "chat"
  | "streamChat"
  | "complete"
  | "streamComplete"
  | "streamFim"
  | "embed"
  | "rerank"
  | "list";
