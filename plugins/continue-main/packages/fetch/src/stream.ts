import { parseSse } from "./sse.js";

export { parseDataLine } from "./sse.js";

export async function* toAsyncIterable(
  nodeReadable: NodeJS.ReadableStream,
): AsyncGenerator<Uint8Array> {
  for await (const chunk of nodeReadable) {
    // @ts-ignore
    yield chunk as Uint8Array;
  }
}

export async function* streamResponse(
  response: Response,
): AsyncGenerator<string> {
  if (response.status === 499) {
    return; // In case of client-side cancellation, just return
  }

  if (response.status !== 200) {
    // Drop provider-controlled error bodies. Neither headers nor arbitrary
    // error text should reach host logs via a thrown stream error.
    const status = response.status;
    const body = response.body as
      | (ReadableStream & { destroy?: () => void })
      | null;
    if (typeof body?.cancel === "function") await body.cancel().catch(() => {});
    else body?.destroy?.();
    throw Object.assign(
      new Error(`Streaming request failed (HTTP ${status})`),
      { status },
    );
  }

  if (!response.body) {
    throw new Error("No response body returned.");
  }

  // Get the major version of Node.js
  const nodeMajorVersion = parseInt(process.versions.node.split(".")[0], 10);
  let chunks = 0;

  try {
    if (nodeMajorVersion >= 20) {
      // Undici responses already expose a Web ReadableStream. Wrapping one in
      // ReadableStream.from() can silently consume zero chunks in Node 20.
      // Only adapt legacy Node streams that do not implement pipeThrough().
      const stream =
        typeof (response.body as any).pipeThrough === "function"
          ? (response.body as ReadableStream<Uint8Array>)
          : (ReadableStream as any).from(response.body);
      for await (const chunk of stream.pipeThrough(
        new TextDecoderStream("utf-8"),
      )) {
        yield chunk;
        chunks++;
      }
    } else {
      // Fallback for Node versions below 20
      // Streaming with this method doesn't work as version 20+ does
      const decoder = new TextDecoder("utf-8");
      const nodeStream = response.body as unknown as NodeJS.ReadableStream;
      for await (const chunk of toAsyncIterable(nodeStream)) {
        yield decoder.decode(chunk, { stream: true });
        chunks++;
      }
    }
  } catch (e) {
    if (e instanceof Error) {
      if (e.name.startsWith("AbortError")) {
        return; // In case of client-side cancellation, just return
      }
      if (e.message.toLowerCase().includes("premature close")) {
        // Premature close can happen for various reasons, including:
        // - Malformed chunks of data received from the server
        // - The server closed the connection before sending the complete response
        // - Long delays from the server during streaming
        // - 'Keep alive' header being used in combination with an http agent and a set, low number of maxSockets
        if (chunks === 0) {
          throw new Error(
            "Stream was closed before any data was received. Try again. (Premature Close)",
          );
        } else {
          throw new Error(
            "The response was cancelled mid-stream. Try again. (Premature Close).",
          );
        }
      }
    }
    throw e;
  }
}

export async function* streamSse(response: Response): AsyncGenerator<any> {
  yield* parseSse(streamResponse(response));
}

export async function* streamJSON(response: Response): AsyncGenerator<any> {
  let buffer = "";
  for await (const value of streamResponse(response)) {
    buffer += value;

    let position;
    while ((position = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, position);
      try {
        const data = JSON.parse(line);
        yield data;
      } catch (e) {
        throw new SyntaxError("Malformed JSON sent from server");
      }
      buffer = buffer.slice(position + 1);
    }
  }
}
