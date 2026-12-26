import { describe, it, expect, vi } from "vitest";
import {
  example,
  exampleTask,
  FIELD,
  FormatError,
  levels,
  markdown,
  parseBlueprint,
  planProblem,
  planningHints,
  removeStep,
  validateBlueprint,
} from "./blueprint";
import { compare, draft, inspectPlan, requester } from "./planning";

const brief = { task: exampleTask, context: "Оставить совместимость" };
const revision = () => ({
  plan: example(),
  notes: "Сохранить профиль",
  reviews: { critic: "Нужен откат" },
});
describe("Architecture plan structure", () => {
  it("parses complete JSON only, preserves independent branches and normalizes edges", () => {
    const x = example();
    x.steps[3].after.reverse();
    const plan = parseBlueprint(
      "```json\n" + JSON.stringify({ ...x, fakeTool: "unsafe" }) + "\n```",
    );
    expect(plan).toEqual(example());
    expect(levels(plan.steps)).toEqual([1, 2, 2, 3]);
    expect(() => parseBlueprint("start" + JSON.stringify(x))).toThrow(
      FormatError,
    );
    expect(() => parseBlueprint(JSON.stringify(x).slice(0, -1))).toThrow(
      FormatError,
    );
  });
  it.each([[0], [2], [3], [1, 1], [0.2], ["1"]])(
    "rejects malformed or cyclic dependencies (%s)",
    (...after: unknown[]) => {
      const x = example();
      x.steps[1].after = after as number[];
      expect(() => validateBlueprint(x)).toThrow(FormatError);
    },
  );
  it("rejects missing checks, excess data, blank goals and ambiguous option names", () => {
    const x = example();
    for (const bad of [
      { goal: " " },
      { risk: "x".repeat(FIELD + 1) },
      { options: Array(5).fill(x.options[0]) },
      {
        options: [
          x.options[0],
          { ...x.options[1], name: " " + x.options[0].name.toUpperCase() },
        ],
      },
      { steps: [] },
      { steps: Array(13).fill(x.steps[0]) },
      { steps: [{ ...x.steps[0], check: "" }] },
    ]) {
      expect(() => validateBlueprint({ ...x, ...bad })).toThrow(FormatError);
    }
  });
  it("keeps prerequisites when removing a branch, remaps and deduplicates", () => {
    const steps = example().steps;
    expect(removeStep(steps, 0).map((s) => s.after)).toEqual([[], [], [1, 2]]);
    expect(removeStep(steps, 1).map((s) => s.after)).toEqual([[], [1], [1, 2]]);
    expect(removeStep(removeStep(steps, 1), 1)[1].after).toEqual([1]);
    expect(steps[3].after).toEqual([2, 3]);
  });
  it("warns about destructive steps, vague and repeated checks without modifying data", () => {
    const steps = example().steps;
    expect(planningHints(steps)).toEqual([]);
    steps[0].title = "Отключение старого провайдера";
    steps[0].check = steps[1].check = "Всё работает корректно.";
    const before = JSON.stringify(steps);
    expect(planningHints(steps)).toHaveLength(3);
    expect(JSON.stringify(steps)).toEqual(before);
  });
  it("requires a real selection and exports only that option together with user context", () => {
    const { plan, notes, reviews } = revision();
    expect(() => markdown(brief.task, plan, undefined, notes)).toThrow(
      FormatError,
    );
    expect(planProblem(plan, 5)).toBeTruthy();
    expect(planProblem({ ...plan, options: [] })).toBeUndefined();
    const md = markdown(brief.task, plan, 1, notes, reviews, brief.context);
    for (const s of [
      brief.task,
      brief.context,
      notes,
      plan.options[1].name,
      reviews.critic,
      "2, 3",
      plan.steps[3].check,
    ])
      expect(md).toContain(s);
    expect(md).not.toContain(plan.options[0].name);
  });
});

describe("Bounded BVC voting on one architecture decision", () => {
  const signal = new AbortController().signal;
  it("stops at a certificate, with blind A/B labels and no other options", async () => {
    const ask = vi.fn(async (_prompt: string, _data: object) => "A");
    const result = await compare(ask, brief, revision(), 2, signal, vi.fn());
    expect(result.decision.winner).toBe(0);
    expect(result.ballots).toEqual([{ left: 0, right: 1, verdict: "A" }]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1]).toMatchObject({
      A: example().options[0],
      B: example().options[1],
      context: brief.context,
    });
    expect(ask.mock.calls[0][1]).not.toHaveProperty("options");
  });
  it("never guesses a winner from invalid votes or forces calls for an unreachable decision", async () => {
    const ask = vi.fn(async () => "unreadable");
    const invalid = await compare(ask, brief, revision(), 2, signal, vi.fn());
    expect(invalid.decision.winner).toBeUndefined();
    const large = revision();
    large.plan.options.push(
      { name: "Proxy", tradeoff: "one more hop" },
      { name: "Service", tradeoff: "deploy" },
    );
    ask.mockClear();
    const result = await compare(ask, brief, large, 1, signal, vi.fn());
    expect(result.decision.winner).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
    await expect(
      compare(ask, brief, large, 13, signal, vi.fn()),
    ).rejects.toThrow(RangeError);
  });
  it("does not commit a ballot after cancellation", async () => {
    const c = new AbortController();
    const ask = vi.fn(async () => {
      c.abort();
      return "A";
    });
    await expect(
      compare(ask, brief, revision(), 2, c.signal, vi.fn()),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it("sends a locked choice and review only on a revision, keeps review roles isolated", async () => {
    const ask = vi.fn(async (_prompt: string, _data: object) => "answer");
    const r = revision();
    await inspectPlan(ask, brief, r.plan, "critic");
    expect(ask.mock.calls[0][1]).toEqual({ ...brief, plan: r.plan });
    await draft(ask, brief, { ...r, selected: 1 });
    expect(ask.mock.calls[1][1]).toMatchObject({
      chosen: r.plan.options[1],
      previous: {
        goal: r.plan.goal,
        risk: r.plan.risk,
        areas: r.plan.steps.map((s) => s.area),
      },
      reviews: r.reviews,
      notes: r.notes,
    });
  });
  it("uses only the selected chat model, no tools, no thinking output", async () => {
    const stream = vi.fn(async function* (_args: object) {
      yield [
        { role: "thinking", content: "ignored" },
        { role: "assistant", content: " partial " },
      ];
      yield [{ role: "assistant", content: "result" }];
    });
    const count = vi.fn();
    const c = new AbortController();
    const ask = requester(
      { llmStreamChat: stream } as unknown as Parameters<typeof requester>[0],
      "Current",
      c.signal,
      count,
    );
    expect(await draft(ask, brief)).toBe("partial result");
    const args = stream.mock.calls[0][0];
    expect(args).toMatchObject({
      title: "Current",
      messages: [
        { role: "system" },
        { role: "user", content: JSON.stringify(brief) },
      ],
    });
    expect(args).not.toHaveProperty("completionOptions.tools");
    c.abort();
    await expect(draft(ask, brief)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(count).toHaveBeenCalledTimes(1);
  });
});
