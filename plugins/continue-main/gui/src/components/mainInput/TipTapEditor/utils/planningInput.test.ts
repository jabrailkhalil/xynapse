import { describe, expect, it } from "vitest";
import type { SlashCommandDescWithSource } from "core";
import {
  resolvePlanningInput,
  localPlannerTitle,
  planningPreviewOnly,
  hasBuiltinPlanner,
} from "./planningInput";

const config: SlashCommandDescWithSource[] = [
  {
    source: "built-in-legacy",
    name: "bvc",
    isLegacy: true,
    description: "Planner",
  },
];
const text = (value: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

function planningEditorInput(...args: Parameters<typeof resolvePlanningInput>) {
  const route = resolvePlanningInput(...args);
  return route && "input" in route ? route.input : undefined;
}

describe("BVC routing", () => {
  it("preserves the dialog block, including its nonvisible settings", () => {
    const block = {
      type: "prompt-block",
      attrs: {
        item: {
          name: "bvc",
          content: '{"difficulty":"medium","bvcParams":{"mode":"pairwise"}}',
        },
      },
    };
    const editor = { content: [block, ...text("Fix parser").content] };
    expect(planningEditorInput(editor, config)).toBe(editor);
    expect(planningEditorInput(editor, [])).toBeUndefined();
    expect(
      planningEditorInput(
        {
          content: [
            ...editor.content,
            { type: "prompt-block", attrs: { item: { name: "other" } } },
          ],
        },
        config,
      ),
    ).toBeUndefined();
  });

  it("routes pasted commands without changing attachments or input history", () => {
    const file = { type: "code-block", attrs: { item: "context" } };
    const editor = {
      content: [...text(" /bvc --pairwise keep 0").content, file],
    };
    const next = planningEditorInput(editor, config);
    expect(next?.content?.[0].attrs?.item.name).toBe("bvc");
    expect(next?.content?.[1].content?.[0].text).toBe("--pairwise keep 0");
    expect(next?.content?.[2]).toBe(file);
    expect(editor.content[0]).toEqual(
      text(" /bvc --pairwise keep 0").content[0],
    );
    expect(
      planningEditorInput(text("/bvc"), config)?.content?.[1].content,
    ).toEqual([]);
  });

  it("handles selections before a command without turning code into flags", () => {
    const attachment = {
      type: "code-block",
      attrs: { item: { content: "/council hard not a command" } },
    };
    const editor = {
      content: [attachment, ...text("/bvc --first-valid plan").content],
    };
    const next = planningEditorInput(editor, config)!;
    expect(next.content?.[0].attrs?.item.name).toBe("bvc");
    expect(next.content?.[1]).toBe(attachment);
    expect(next.content?.[2].content?.[0].text).toBe("--first-valid plan");
    expect(localPlannerTitle(next)).toBe("BVC · --first-valid plan");
    expect(localPlannerTitle(editor)).toBeUndefined();
    expect(
      resolvePlanningInput({ content: [attachment] }, config),
    ).toBeUndefined();
    expect(
      resolvePlanningInput(
        { content: [attachment, ...text("Please review").content] },
        config,
      ),
    ).toBeUndefined();
    expect(resolvePlanningInput(editor, [])).toMatchObject({
      error: expect.stringMatching(/unavailable/),
    });
    expect(resolvePlanningInput(editor, config, true)).toMatchObject({
      error: expect.stringMatching(/inline editing/),
    });
    expect(
      resolvePlanningInput(
        { content: [{ type: "image" }, ...editor.content] },
        config,
      ),
    ).toMatchObject({ error: expect.stringMatching(/image/) });
  });

  it("leaves other text, code and shadowing commands alone", () => {
    for (const raw of ["check /bvc", "/bvc2", "/bvc-ide", "/council", ""]) {
      expect(planningEditorInput(text(raw), config)).toBeUndefined();
    }
    expect(
      planningEditorInput(
        { content: [...text("An example").content, ...text("/bvc").content] },
        config,
      ),
    ).toBeUndefined();
    expect(
      hasBuiltinPlanner([
        { ...config[0], source: "config-ts-slash-command" },
        ...config,
      ]),
    ).toBe(false);
    expect(hasBuiltinPlanner([{ ...config[0], isLegacy: false }])).toBe(false);
  });

  it("routes free Council only when its own built-in is active", () => {
    const command = { ...config[0], name: "council" };
    const next = planningEditorInput(text("/council hard build"), [command]);
    expect(next?.content?.[0].attrs?.item.name).toBe("council");
    expect(next?.content?.[1].content?.[0].text).toBe("hard build");
    expect(
      planningEditorInput(text("/councilx bad"), [command]),
    ).toBeUndefined();
    expect(
      planningEditorInput(text("/bvc --first-valid start"), [command]),
    ).toBeUndefined();
  });

  it("only lets Edit and Full write project files", () => {
    expect(
      ["plan", "background", "agent", "full", "chat", "unknown", ""].map(
        planningPreviewOnly,
      ),
    ).toEqual([true, true, false, false, true, true, true]);
  });
});
