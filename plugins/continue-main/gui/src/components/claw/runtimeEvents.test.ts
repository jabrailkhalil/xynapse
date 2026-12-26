import { describe, expect, it } from "vitest";
import {
  DEFAULT_CORE_RUN_STATE as idle,
  MAX_LOG_CHARS,
  reduceRuntimeEvent as reduce,
} from "./runtimeEvents";

const start = {
  kind: "start" as const,
  runId: "a",
  text: "begin",
  model: "one",
};
const chunk = { kind: "chunk" as const, runId: "a", text: " line" };
const end = { kind: "end" as const, runId: "a", exitCode: 0 };

describe("runtime event order", () => {
  it("discards chunks from another session and late arrivals after exit", () => {
    const state = reduce(idle, start, "Lab");
    expect(reduce(state, { ...chunk, runId: "b" }, "Lab")).toBe(state);
    const done = reduce(reduce(state, chunk, "Lab"), end, "Lab");
    expect(done.status).toBe("done");
    expect(done.output.map((c) => c.text).join("")).toBe("begin line");
    expect(reduce(done, chunk, "Lab")).toBe(done);
    expect(reduce(done, start, "Lab")).toBe(done);
    const next = reduce(done, { ...start, runId: "b" }, "Lab");
    expect(next.output.map((c) => c.text)).toEqual(["begin"]);
    expect(reduce(next, end, "Lab")).toBe(next);
  });
  it("does not turn a reported error into success when the child exits", () => {
    const error = reduce(
      idle,
      { kind: "error", runId: "a", text: "setup failed" },
      "Environment",
    );
    expect(error.status).toBe("error");
    expect(reduce(error, end, "Environment")).toBe(error);
    expect(reduce(idle, { ...end, exitCode: null }, "Environment").status).toBe(
      "error",
    );
  });
  it("bounds memory by both characters and chunk count", () => {
    let state = reduce(idle, start, "Lab");
    for (let i = 0; i < 800; i++) state = reduce(state, chunk, "Lab");
    expect(state.output.length).toBeLessThanOrEqual(512);
    expect(new Set(state.output.map((c) => c.id)).size).toBe(
      state.output.length,
    );
    state = reduce(
      state,
      { ...chunk, text: "x".repeat(MAX_LOG_CHARS + 10) },
      "Lab",
    );
    expect(state.output).toHaveLength(1);
    expect(state.output[0].text).toHaveLength(MAX_LOG_CHARS);
  });
});
