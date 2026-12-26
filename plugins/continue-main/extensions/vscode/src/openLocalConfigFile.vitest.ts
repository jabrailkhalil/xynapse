import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as YAML from "yaml";

const show = vi.hoisted(() => vi.fn());
vi.mock("vscode", () => ({
  Uri: { file: (fsPath: string) => ({ fsPath, scheme: "file" }) },
  window: { showTextDocument: show },
}));
vi.mock("./util/vscode", () => ({ getViewColumnOfFile: () => 2 }));
vi.mock("dotenv", () => ({ default: { config: vi.fn() } }));

describe("Open Config File", () => {
  let profile: string;
  let open: () => Promise<void>;
  const yaml = YAML.stringify({
    name: "Local",
    version: "1.0.0",
    schema: "v1",
    models: [
      { name: "Edit", provider: "ollama", model: "test", roles: ["edit"] },
    ],
  });
  const json = JSON.stringify({
    models: [{ title: "Chat", provider: "ollama", model: "test" }],
  });

  beforeEach(async () => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), "xynapse-open-config-"));
    vi.stubEnv("XYNAPSE_GLOBAL_DIR", profile);
    vi.stubEnv("XYNAPSE_YANDEX_API_KEY", "");
    vi.stubEnv("XYNAPSE_YANDEX_FOLDER_ID", "");
    // The paths module captures the profile root when imported.
    vi.resetModules();
    open = (await import("./openLocalConfigFile")).openLocalConfigFile;
    show.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const name of ["config.yaml", "config.json"]) {
      fs.rmSync(path.join(profile, name), { force: true });
    }
    fs.rmdirSync(profile);
  });

  function expectOpen(name: string) {
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(
      { fsPath: path.join(profile, name), scheme: "file" },
      { preview: false, viewColumn: 2 },
    );
  }

  it.each([
    { source: "YAML", files: { "config.yaml": yaml }, expected: "config.yaml" },
    { source: "JSON", files: { "config.json": json }, expected: "config.json" },
    {
      source: "both files",
      files: { "config.yaml": yaml, "config.json": json },
      expected: "config.yaml",
    },
  ])(
    "opens $expected for $source without changing models or roles",
    async ({ files, expected }) => {
      for (const [name, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(profile, name), content);
      }
      await open();
      expectOpen(expected);
      expect(fs.readdirSync(profile).sort()).toEqual(Object.keys(files).sort());
      for (const [name, content] of Object.entries(files)) {
        expect(fs.readFileSync(path.join(profile, name), "utf8")).toBe(content);
      }
    },
  );

  it("creates and opens the default YAML on first use", async () => {
    await open();
    expectOpen("config.yaml");
    expect(fs.readdirSync(profile)).toEqual(["config.yaml"]);
    const created = fs.readFileSync(path.join(profile, "config.yaml"), "utf8");
    expect(YAML.parse(created)).toMatchObject({
      schema: "v1",
      models: [],
      slashCommands: [{ name: "bvc" }, { name: "council" }],
    });
  });

  it("settles with the editor error if the file cannot be opened", async () => {
    show.mockRejectedValueOnce(new Error("Cannot open file"));
    await expect(open()).rejects.toThrow("Cannot open file");
  });
});
