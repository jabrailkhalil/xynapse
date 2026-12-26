import { Readable } from "stream";
import { describe, expect, it, test } from "vitest";
import { parseDataLine, streamSse } from "./stream.js";
import { parseSse } from "./sse.js";

async function collect(stream: AsyncIterable<unknown>) {
  const items = [];
  for await (const item of stream) items.push(item);
  return items;
}

function createMockResponse(sseLines: string[]): Response {
  // Create a Readable stream that emits the SSE lines
  const stream = new Readable({
    read() {
      for (const line of sseLines) {
        this.push(line + "\n\n");
      }
      this.push(null); // End of stream
    },
  }) as any;

  // Minimal Response mock
  return {
    status: 200,
    body: stream,
    text: async () => "",
  } as unknown as Response;
}

describe("streamSse", () => {
  it("keeps all events around pings and stops at DONE in the same packet", async () => {
    const response = new Response(
      ': ping\n\ndata: {"a":1}\n\n: ping\n\ndata: {"b":2}\n\ndata: [DONE]\n\ndata: {invalid}\n\n',
    );
    expect(await collect(streamSse(response))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("joins data fields across arbitrary UTF-8 and CRLF boundaries", async () => {
    const bytes = Buffer.from(
      '\uFEFFid: 1\r\nevent: update\r\ndata: {\r\n: ping\r\ndata: "text": "Привет 🌍"\r\ndata: }\r\n\r\ndata: {"b":2}\r\rdata:[DONE]\r',
    );
    const response = {
      status: 200,
      body: Readable.from(Array.from(bytes, (b) => Buffer.from([b]))),
    } as unknown as Response;
    expect(await collect(streamSse(response))).toEqual([
      { text: "Привет 🌍" },
      { b: 2 },
    ]);
  });

  it("preserves line-delimited JSON and a final line without a separator", async () => {
    const response = new Response(
      'data: {"n":1}\ndata:{"n":2}\ndata:\n\ndata: {"n":3}',
    );
    expect(await collect(streamSse(response))).toEqual([
      { n: 1 },
      { n: 2 },
      { n: 3 },
    ]);
  });

  it("closes the iterator at DONE before reading a later packet", async () => {
    let closed = false;
    async function* source() {
      try {
        yield "data:[DONE]\n";
        throw new Error("read after DONE");
      } finally {
        closed = true;
      }
    }
    expect(await collect(parseSse(source()))).toEqual([]);
    expect(closed).toBe(true);
  });

  it("applies an optional size limit per event, independent of packet size", async () => {
    const one = 'data: {"a":1}\n\n';
    const source = (text: string) =>
      parseSse(Readable.from([text]), {
        maxEventLength: 15,
      });
    expect(await collect(source(one.repeat(3)))).toHaveLength(3);
    await expect(collect(source('data: {"a":1234567}'))).rejects.toThrow(
      "size limit",
    );
    await expect(
      collect(source('data: {\ndata: "a":1,\ndata: "b":2,\ndata: "c":3}\n\n')),
    ).rejects.toThrow("size limit");
  });

  it.each([
    'data: {"error": \ndata: {"message":"test-private-content"}}\n\n',
    'data: {"text":\ndata: test-private-content',
    "data: {test-private-content}\ndata: [DONE]\n",
  ])(
    "rejects malformed or failed events without echoing their payload",
    async (text) => {
      const failure = collect(streamSse(new Response(text)));
      await expect(failure).rejects.toThrow(
        /Malformed JSON|provider reported a failure/,
      );
      await expect(failure).rejects.not.toThrow("test-private-content");
    },
  );

  it("reads a native Web Response stream without dropping chunks", async () => {
    const response = new Response(
      'data: {"text":"first"}\n\ndata: {"text":"second"}\n\ndata: [DONE]\n\n',
      { headers: { "Content-Type": "text/event-stream" } },
    );

    const results = [];
    for await (const data of streamSse(response)) {
      results.push(data);
    }

    expect(results).toEqual([{ text: "first" }, { text: "second" }]);
  });

  it("yields parsed SSE data objects that ends with `data:[DONE]`", async () => {
    const sseLines = [
      'data: {"foo": "bar"}',
      'data: {"baz": 42}',
      "data:[DONE]",
    ];
    const response = createMockResponse(sseLines);

    const results = [];
    for await (const data of streamSse(response)) {
      results.push(data);
    }

    expect(results).toEqual([{ foo: "bar" }, { baz: 42 }]);
  });

  it("yields parsed SSE data objects that ends with `data: [DONE]` (with a space before [DONE]", async () => {
    const sseLines = [
      'data: {"foo": "bar"}',
      'data: {"baz": 42}',
      "data: [DONE]",
    ];
    const response = createMockResponse(sseLines);

    const results = [];
    for await (const data of streamSse(response)) {
      results.push(data);
    }

    expect(results).toEqual([{ foo: "bar" }, { baz: 42 }]);
  });

  it("throws on malformed JSON", async () => {
    const sseLines = ['data: {"foo": "bar"', "data:[DONE]"];
    const response = createMockResponse(sseLines);

    const iterator = streamSse(response)[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow(/Malformed JSON/);
  });
});

describe("parseDataLine", () => {
  test("parseDataLine should parse valid JSON data with 'data: ' prefix", () => {
    const line = 'data: {"message":"hello","status":"ok"}';
    const result = parseDataLine(line);
    expect(result).toEqual({ message: "hello", status: "ok" });
  });

  test("parseDataLine should parse valid JSON data with 'data:' prefix (no space)", () => {
    const line = 'data:{"message":"hello","status":"ok"}';
    const result = parseDataLine(line);
    expect(result).toEqual({ message: "hello", status: "ok" });
  });

  test("parseDataLine should throw error for malformed JSON", () => {
    const line = "data: {invalid json}";
    expect(() => parseDataLine(line)).toThrow(
      "Malformed JSON sent from server",
    );
  });

  test("parseDataLine should throw error when data contains error field", () => {
    const line = 'data: {"error":"something went wrong"}';
    expect(() => parseDataLine(line)).toThrow(
      "Error streaming response: provider reported a failure",
    );
  });

  test("parseDataLine should throw error when data contains error object with message", () => {
    const line = 'data: {"error":{"message":"detailed error message"}}';
    expect(() => parseDataLine(line)).toThrow(
      "Error streaming response: provider reported a failure",
    );
  });

  test("parseDataLine should handle empty objects", () => {
    const line = "data: {}";
    const result = parseDataLine(line);
    expect(result).toEqual({});
  });

  test("parseDataLine should handle arrays", () => {
    const line = "data: [1,2,3]";
    const result = parseDataLine(line);
    expect(result).toEqual([1, 2, 3]);
  });

  test("parseDataLine should handle nested objects", () => {
    const line = 'data: {"user":{"name":"John","age":30}}';
    const result = parseDataLine(line);
    expect(result).toEqual({ user: { name: "John", age: 30 } });
  });
});
