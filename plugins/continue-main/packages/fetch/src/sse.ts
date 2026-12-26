// JSON sent over SSE. Some compatible servers also send one complete JSON
// object per line, without the blank separator between events.
function parsePayload(payload: string): any {
  let value;
  try {
    value = JSON.parse(payload);
  } catch {
    // A JSON syntax error can contain a fragment of the response.
    throw new SyntaxError("Malformed JSON sent from server");
  }
  if (value?.error) {
    throw new Error("Error streaming response: provider reported a failure");
  }
  return value;
}

export function parseDataLine(line: string): any {
  return parsePayload(line.slice("data:".length));
}

function checkSize(length: number, limit: number) {
  if (length > limit) throw new Error("Stream event exceeds the size limit");
}

// CR, LF and CRLF can occur in the same stream. A CR at the end of a chunk
// terminates a line immediately, even when the next chunk starts with LF.
async function* lines(chunks: AsyncIterable<string>, limit: number) {
  let pending = "";
  let afterCR = false;
  let first = true;
  for await (const chunk of chunks) {
    if (!chunk) continue;
    let start = 0;
    if (first && chunk[0] === "\uFEFF") start++;
    first = false;
    if (afterCR && chunk[0] === "\n") start++;
    afterCR = chunk.endsWith("\r");

    for (let i = start; i < chunk.length; i++) {
      if (chunk[i] !== "\r" && chunk[i] !== "\n") continue;
      checkSize(pending.length + i - start, limit);
      yield pending + chunk.slice(start, i);
      pending = "";
      if (chunk[i] === "\r" && chunk[i + 1] === "\n") i++;
      start = i + 1;
    }
    checkSize(pending.length + chunk.length - start, limit);
    pending += chunk.slice(start);
  }
  if (pending) yield pending;
}

/** Decode JSON data fields in an already UTF-8 decoded event stream. */
export async function* parseSse(
  chunks: AsyncIterable<string>,
  { maxEventLength = Infinity }: { maxEventLength?: number } = {},
): AsyncGenerator<any> {
  let multiline = "";
  for await (const line of lines(chunks, maxEventLength)) {
    if (line === "") {
      if (multiline) yield parsePayload(multiline);
      multiline = "";
      continue;
    }
    // Ignore comments (including keep-alives), event names, ids and retries.
    if (!line.startsWith("data:")) continue;
    const field = line.slice("data:".length).replace(/^ /, "");
    if (multiline) {
      checkSize(multiline.length + 1 + field.length, maxEventLength);
      multiline += "\n" + field;
      continue;
    }
    if (!field.trim()) continue;
    if (field.trim() === "[DONE]") return;

    // A complete JSON value needs no lookahead. For pretty-printed JSON,
    // assemble all data fields and parse once at the event boundary.
    let value;
    try {
      value = parsePayload(field);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      multiline = field;
      continue;
    }
    if (value != null) yield value;
  }

  // Keep support for providers that omit the last blank line.
  if (multiline) yield parsePayload(multiline);
}
