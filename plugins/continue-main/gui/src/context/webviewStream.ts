import type { Message } from "core/protocol/messenger";
import type { WebviewGeneratorMessage } from "core/protocol/util";

const BATCH_INTERVAL_MS = 50;

interface StreamOptions {
  messageId: string;
  signal?: AbortSignal;
  start: (deliveryFailed: () => void) => void;
  close: (abort: boolean) => void;
}

/** One listener per request. Only unconsumed chunks are retained. */
export function webviewStream<Chunk, Result>({
  messageId,
  signal,
  start,
  close,
}: StreamOptions): AsyncGenerator<Chunk[], Result | undefined> {
  let chunks: Chunk[] = [];
  let active = false;
  let result: Result | undefined;
  let error: Error | undefined;
  let wake: (() => void) | undefined;
  let timer: number | undefined;
  let nextBatchAt = 0;

  function notify() {
    window.clearTimeout(timer);
    timer = undefined;
    wake?.();
    wake = undefined;
  }

  // The first batch is immediate. Schedule one wake-up only when both the
  // reader and some chunks are waiting. Terminal events bypass this delay.
  function scheduleBatch() {
    if (!wake || timer !== undefined || !chunks.length) {
      return;
    }
    const delay = nextBatchAt - performance.now();
    if (delay > 0) {
      timer = window.setTimeout(notify, Math.ceil(delay));
    } else {
      notify();
    }
  }

  function finish(abort: boolean, failure?: Error) {
    if (!active) {
      return;
    }
    active = false;
    error = failure;
    if (abort || failure) {
      chunks = [];
    }
    window.removeEventListener("message", receive);
    signal?.removeEventListener("abort", cancel);
    notify();
    close(abort);
  }

  function cancel() {
    finish(true);
  }

  function deliveryFailed() {
    finish(false, new Error("Unable to send the stream request to the IDE."));
  }

  function invalidResponse() {
    finish(true, new Error("Invalid stream response from the IDE."));
  }

  function receive({
    data,
  }: MessageEvent<Message<WebviewGeneratorMessage<Chunk, Result>>>) {
    if (data?.messageId !== messageId) {
      return;
    }

    const reply = data.data;
    if (!reply || typeof reply !== "object") {
      invalidResponse();
    } else if (reply.status === "error" || "error" in reply) {
      const message = typeof reply.error === "string" && reply.error.trim();
      finish(false, new Error(message || "The IDE stream failed."));
    } else if (
      typeof reply.done !== "boolean" ||
      (reply.status !== undefined && reply.status !== "success") ||
      (!reply.done && !("content" in reply))
    ) {
      invalidResponse();
    } else if (reply.done) {
      result = reply.content;
      finish(false);
    } else {
      chunks.push(reply.content);
      scheduleBatch();
    }
  }

  async function* read(): AsyncGenerator<Chunk[], Result | undefined> {
    if (signal?.aborted) {
      return;
    }
    active = true;
    try {
      window.addEventListener("message", receive);
      signal?.addEventListener("abort", cancel);
      try {
        start(deliveryFailed);
      } catch {
        deliveryFailed();
      }

      while (active || chunks.length) {
        if (active) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            scheduleBatch();
          });
        }
        if (chunks.length) {
          const batch = chunks;
          chunks = [];
          nextBatchAt = performance.now() + BATCH_INTERVAL_MS;
          yield batch;
        }
      }
      if (error) {
        throw error;
      }
      return result;
    } finally {
      cancel();
      chunks = [];
      result = undefined;
      error = undefined;
    }
  }

  // Native async generators queue return/throw behind an outstanding next().
  // Wake it first, even if the IDE never sends another message.
  const reader = read();
  const end = reader.return.bind(reader);
  const raise = reader.throw.bind(reader);
  reader.return = (value) => {
    cancel();
    return end(value);
  };
  reader.throw = (reason) => {
    cancel();
    return raise(reason);
  };
  return reader;
}
