import type { SlashCommandDescWithSource } from "core";
import { describe, expect, it, vi } from "vitest";
import { previewPlanner } from "./previewPlanner";

const planner = (name: string): SlashCommandDescWithSource => ({
  name,
  source: "built-in-legacy",
  description: "Plan",
  isLegacy: true,
});
const config = {
  task: "Review <p> as a literal tag",
  difficulty: "medium" as const,
  roles: ["Developer", "Reviewer"].map((name) => ({
    name,
    modelTitle: "Selected",
  })),
  bvcParams: { mode: "pairwise" as const },
  saveDiscussion: true,
};

describe("read-only Lab previews", () => {
  it.each(["bvc", "council"] as const)(
    "runs the real %s command, preserving the profile and ignoring hidden output",
    async (mode) => {
      const ctrl = new AbortController();
      const llmStreamChat = vi.fn(async function* () {
        yield [
          { role: "thinking" as const, content: "private" },
          { role: "assistant" as const, content: "visible" },
        ];
        yield [{ role: "assistant" as const, content: " preview" }];
        return undefined;
      });
      let text = "";
      for await (const part of previewPlanner(
        { llmStreamChat },
        [planner(mode)],
        "Selected",
        mode,
        config,
        ctrl.signal,
      ))
        text += part;
      expect(text).toBe("visible preview");
      expect(llmStreamChat).toHaveBeenCalledOnce();
      expect(llmStreamChat).toHaveBeenCalledWith(
        expect.objectContaining({
          completionOptions: {},
          title: "Selected",
          legacySlashCommandData: {
            input:
              JSON.stringify({
                difficulty: "medium",
                roles: config.roles,
                bvcParams: config.bvcParams,
                saveDiscussion: false,
              }) +
              "\n" +
              config.task,
            command: { ...planner(mode), params: { bvcPreviewOnly: true } },
            contextItems: [],
            selectedCode: [],
            historyIndex: 0,
          },
        }),
        ctrl.signal,
      );
    },
  );
  it("does not execute shadowing commands or pre-cancelled previews", async () => {
    const ctrl = new AbortController();
    const messenger = { llmStreamChat: vi.fn() };
    const shadowed: SlashCommandDescWithSource[] = [
      { ...planner("bvc"), source: "config-ts-slash-command" },
      planner("bvc"),
    ];
    const make = () =>
      previewPlanner(messenger, shadowed, "Model", "bvc", config, ctrl.signal);
    await expect(make().next()).rejects.toThrow("unavailable");
    ctrl.abort();
    expect((await make().next()).done).toBe(true);
    expect(messenger.llmStreamChat).not.toHaveBeenCalled();
  });
});
