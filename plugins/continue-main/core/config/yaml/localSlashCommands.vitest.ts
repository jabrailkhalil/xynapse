import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { defaultConfig } from "../default";
import { localSlashCommands } from "./localSlashCommands";

describe("local planner commands", () => {
  it("includes the planners in the first-run YAML", () => {
    const raw = YAML.parse(YAML.stringify(defaultConfig));
    expect(raw.slashCommands.map((cmd: { name: string }) => cmd.name)).toEqual([
      "bvc",
      "council",
    ]);
  });

  it("supports older profiles before and after model setup without rewriting them", () => {
    const raw = { name: "Xynapse Config", models: [] as string[] };
    for (const models of [[], ["local"]]) {
      raw.models = models;
      expect(localSlashCommands(raw).map((cmd) => cmd.name)).toEqual([
        "bvc",
        "council",
      ]);
      expect(raw).not.toHaveProperty("slashCommands");
    }
  });

  it("preserves explicit opt-outs and configured commands", () => {
    const command = { name: "council", params: { rounds: 1 } };
    expect(localSlashCommands({ slashCommands: [] })).toEqual([]);
    expect(localSlashCommands({ slashCommands: [command] })).toEqual([command]);
  });

  it("does not enable the planners through malformed settings", () => {
    for (const invalid of [null, [], "", { slashCommands: null }, { slashCommands: [null, {}] }]) {
      expect(localSlashCommands(invalid)).toEqual([]);
    }
  });
});
