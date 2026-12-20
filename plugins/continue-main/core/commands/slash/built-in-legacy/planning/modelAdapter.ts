import type { ChatMessage, ILLM } from "../../../../index.js";
import { renderChatMessage } from "../../../../util/messageContent.js";
import type {
  BvcMessage,
  BvcModelAdapter,
  BvcModelChunk,
} from "../../../../../packages/bvc/src/index.js";
import type { CouncilAgent } from "./participants.js";
function normalizeBvcFinishReason(
  value: unknown,
): "stop" | "length" | "refusal" | "unknown" {
  if (typeof value !== "string") return "unknown";
  switch (value.toLowerCase()) {
    case "stop":
    case "end_turn":
      return "stop";
    case "length":
    case "max_tokens":
    case "incomplete":
      return "length";
    case "refusal":
    case "content_filter":
    case "blocked":
    case "tool_calls":
    case "tool_use":
    case "function_call":
    case "safety":
      return "refusal";
    default:
      return "unknown";
  }
}

export function createBvcAdapter(agents: CouncilAgent[]): {
  adapter: BvcModelAdapter;
  roles: Array<{ name: string; modelId: string; systemPrompt: string }>;
} {
  const llms = new Map<string, ILLM>();
  const profiles = new Map<ILLM, string>();
  const roles = agents.map((agent) => {
    // The SDK writes modelId to the discussion trace. Keep internal
    // profile identifiers out of that file.
    const modelId =
      profiles.get(agent.llm) ??
      `M${profiles.size + 1} ${agent.llm.title || agent.llm.model}`;
    profiles.set(agent.llm, modelId);
    llms.set(modelId, agent.llm);
    return { name: agent.name, modelId, systemPrompt: agent.systemPrompt };
  });

  const adapter: BvcModelAdapter = {
    async *stream(request) {
      const model = llms.get(request.modelId);
      if (!model)
        throw new Error(`BVC model is unavailable: ${request.modelId}`);
      const messages: ChatMessage[] = request.messages.map(
        (message: BvcMessage) => ({
          role: message.role,
          content: message.content,
        }),
      );
      yield* planningStream(model, messages, request.signal, {
        maxTokens: request.maxOutputTokens,
        temperature: 0,
      });
    },
  };
  return { adapter, roles };
}

async function* planningStream(
  model: ILLM,
  messages: ChatMessage[],
  signal: AbortSignal,
  options?: Parameters<ILLM["streamChat"]>[2],
): AsyncGenerator<BvcModelChunk> {
  for await (const chunk of model.streamChat(messages, signal, options)) {
    if (signal.aborted) return;
    // Keep the SDK timeout responsive even for empty or hidden chunks.
    if (chunk.role !== "assistant" && chunk.role !== "thinking") {
      yield {};
      continue;
    }
    if (chunk.role === "assistant" && chunk.toolCalls?.length)
      throw new Error("Planning cannot execute tools");
    const reasons = [chunk.metadata?.finishReason, chunk.metadata?.stopReason];
    if (
      reasons.some((r) => typeof r === "string" && r.toLowerCase() === "error")
    )
      throw new Error("The model provider reported a failed response");
    const normalized = reasons.map(normalizeBvcFinishReason);
    const finishReason = normalized.includes("refusal")
      ? "refusal"
      : normalized.includes("length")
        ? "length"
        : normalized.includes("stop")
          ? "stop"
          : "unknown";
    const usage = chunk.usage
      ? {
          inputTokens: chunk.usage.promptTokens,
          outputTokens: chunk.usage.completionTokens,
        }
      : undefined;
    const text = chunk.role === "assistant" ? renderChatMessage(chunk) : "";
    yield { text, usage, finishReason };
  }
}

/** A provider may ignore AbortSignal while its next network read is pending.
 * Detach the current waiter without accumulating listeners across fragments.
 * Promise.race also observes a late error from a transport that did cancel.
 */
async function nextOrCancel<T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  let onAbort!: () => void;
  const cancelled = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined);
  });
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([iterator.next(), cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Free-form Council shares the stream contract but has no BVC metrics. */
export async function* councilTurn(
  model: ILLM,
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<string, string | undefined> {
  if (signal.aborted) return;
  let content = "";
  let stopped = false;
  const request = new AbortController();
  const cancel = () => request.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const iterator = planningStream(model, messages, request.signal);
  let complete = false;
  try {
    for (;;) {
      const step = await nextOrCancel(iterator, request.signal);
      if (!step || signal.aborted) return;
      if (step.done) {
        complete = true;
        break;
      }
      const chunk = step.value;
      if (chunk.finishReason === "refusal" || chunk.finishReason === "length") {
        yield "\n**Incomplete response excluded from planning.**\n";
        return;
      }
      // Only a terminal event covering the last visible text confirms a plan.
      // A trailing usage-only event can follow that confirmation.
      if (chunk.text) stopped = false;
      if (chunk.finishReason === "stop") stopped = true;
      if (chunk.text) {
        content += chunk.text;
        yield chunk.text;
      }
    }
  } catch {
    if (!signal.aborted)
      yield "\n**The model request failed. Its partial response was excluded.**\n";
    return;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!complete) {
      request.abort();
      // Async generators queue return behind an outstanding next(). Waiting
      // here would block the host on the same uncooperative provider again.
      void iterator.return(undefined).catch(() => {});
    }
  }
  if (signal.aborted) return;
  if (!stopped || !content.trim()) {
    yield "\n**No confirmed response. Check the provider's streaming settings.**\n";
    return;
  }
  return content;
}
