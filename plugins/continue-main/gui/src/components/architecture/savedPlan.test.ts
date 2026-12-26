import { describe, expect, it } from "vitest";
import { example, exampleTask, FormatError, TASK } from "./blueprint";
import { exportPlan, importPlan, NOTES_LIMIT } from "./savedPlan";

const project = {
  brief: { task: exampleTask, context: "Строка 1\nСтрока 2" },
  plan: example(),
  notes: "Согласовать откат",
  selected: 0,
};
describe("Saved BVC map", () => {
  it("round trips user-editable fields without authorization, votes, or hidden history", () => {
    const saved = exportPlan({
      ...project,
      ...{
        approved: true,
        vote: { winner: 1 },
        reviews: { critic: "hidden" },
        cap: 9,
        prior: project,
      },
    });
    expect(importPlan("\ufeff" + saved)).toEqual(project);
    const fields = JSON.parse(saved);
    expect(Object.keys(fields).sort()).toEqual([
      "context",
      "format",
      "notes",
      "plan",
      "selected",
      "task",
    ]);
    expect(
      importPlan(
        JSON.stringify({
          ...fields,
          approved: true,
          reviews: { critic: "hidden" },
          plan: { ...fields.plan, tools: ["test"] },
        }),
      ),
    ).toEqual(project);
  });
  it("keeps an unresolved choice unresolved", () => {
    const saved = exportPlan({ ...project, selected: undefined });
    expect(importPlan(saved).selected).toBeUndefined();
  });
  it("rejects malformed or oversized fields and out-of-range choices", () => {
    const fields = JSON.parse(exportPlan(project));
    for (const patch of [
      { format: "custom" },
      { task: " " },
      { context: "s".repeat(TASK + 1) },
      { notes: "x".repeat(NOTES_LIMIT + 1) },
      { selected: -1 },
      { selected: 2 },
      { selected: "0" },
      { selected: null },
      { plan: { ...project.plan, steps: [] } },
    ]) {
      expect(() => importPlan(JSON.stringify({ ...fields, ...patch }))).toThrow(
        FormatError,
      );
    }
    for (const raw of ["null", "[]", "false", "{", JSON.stringify(example())])
      expect(() => importPlan(raw)).toThrow(FormatError);
  });
});
