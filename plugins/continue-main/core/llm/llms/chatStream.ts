import { streamSse } from "@xynapse/fetch";
import type { ChatMessage } from "../../index.js";
import { renderChatMessage } from "../../util/messageContent.js";
import { PublicError } from "../../util/publicError.js";
import { createChatCompletionConverter } from "../openaiTypeConverters.js";

/** A plain completion has no channel for reasoning, tool calls or metadata. */
export async function* assistantText(messages: AsyncIterable<ChatMessage>) {
  for await (const message of messages) {
    if (message.role !== "assistant") continue;
    const text = renderChatMessage(message);
    if (text) yield text;
  }
}

/** A single network packet can contain more events after cancellation. */
export async function* responseEvents<T>(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<T> {
  signal?.throwIfAborted();
  for await (const event of streamSse(response)) {
    signal?.throwIfAborted();
    yield event;
    signal?.throwIfAborted();
  }
  // The transport can turn an AbortError into an ordinary end of stream.
  signal?.throwIfAborted();
}

export function checkCompletionReason(reason: unknown) {
  if (reason === "error") {
    throw new PublicError(
      "The provider reported a failed completion. Try again.",
    );
  }
}

export async function* chatCompletionStream(
  response: Response,
  signal: AbortSignal,
): AsyncGenerator<ChatMessage> {
  const convert = createChatCompletionConverter();
  type Chunk = Parameters<typeof convert>[0];
  for await (const event of responseEvents<Chunk>(response, signal)) {
    checkCompletionReason(event.choices?.[0]?.finish_reason);
    for (const message of convert(event)) {
      signal.throwIfAborted();
      yield message;
    }
  }
}

export async function readResponseJson<T>(
  response: Response,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  let body;
  try {
    body = await response.json();
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof SyntaxError)) throw error;
    throw new PublicError("The provider returned an invalid JSON response.");
  }
  signal?.throwIfAborted();
  if (!body || typeof body !== "object" || Array.isArray(body) || body.error)
    throw new PublicError("The provider did not return a valid completion.");
  return body;
}
