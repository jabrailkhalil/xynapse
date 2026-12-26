import { modelSchema, type ConfigYaml } from "@xynapse/config-yaml";
import { describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";
import type { JSONModelDescription, XynapseConfig } from "..";
import { editConfigFile } from "../util/paths";
import { addModel } from "./util";
import { llmsFromModelConfig } from "./yaml/models";

vi.mock("../util/paths", () => ({ editConfigFile: vi.fn() }));
vi.mock("../util/GlobalContext", () => ({ GlobalContext: class {} }));
vi.mock("../llm/llms", () => ({
  LLMClasses: ["azure", "vertexai", "watsonx", "yandex_gpt"].map(
    (name) =>
      class TestModel {
        static providerName = name;
        constructor(options: object) {
          Object.assign(this, options);
        }
      },
  ),
}));

function model(provider: string): JSONModelDescription {
  return {
    title: "Test",
    model: "test-id",
    provider,
    underlyingProviderName: provider,
  };
}

function yamlProfile(models: ConfigYaml["models"] = []) {
  const profile: ConfigYaml = { name: "Test", version: "1.0.0", models };
  vi.mocked(editConfigFile).mockImplementationOnce((_, edit) => edit(profile));
  return profile;
}

describe("addModel", () => {
  it.each([
    {
      provider: "azure",
      fields: {
        deployment: "test",
        apiVersion: "v1",
        apiType: "azure" as const,
      },
    },
    {
      provider: "vertexai",
      fields: { projectId: "test", region: "test-region" },
    },
    {
      provider: "watsonx",
      fields: { projectId: "test", apiVersion: "v2", deploymentId: "test-d" },
    },
  ])(
    "round-trips $provider through YAML, schema and runtime options",
    async ({ provider, fields }) => {
      const profile = yamlProfile();
      const input = {
        ...model(provider),
        ...fields,
        apiKey: "synthetic",
        env: { ignored: "unexpected" },
        secretAccessKey: "not-an-env-option",
        completionOptions: { temperature: 0 },
        contextLength: 8192,
      };
      addModel(input);
      const saved = modelSchema.parse(parse(stringify(profile)).models[0]);
      expect(saved.env).toEqual(fields);
      expect(saved.apiKey).toBe("synthetic");
      expect(saved.defaultCompletionOptions).toEqual({
        contextLength: 8192,
        temperature: 0,
      });
      const [instance] = await llmsFromModelConfig({
        model: saved,
        uniqueId: "stub",
        config: {} as XynapseConfig,
        llmLogger: { createInteractionLog: vi.fn() },
      });
      expect(instance).toMatchObject({ ...fields, contextLength: 8192 });
    },
  );

  it("preserves Yandex folder settings and an explicit inline edit role", () => {
    const profile = yamlProfile();
    const input = {
      ...model("yandex_gpt"),
      folderId: "folder",
      requestOptions: { timeout: 500 },
    };
    addModel(input, "inlineEdit");
    expect(profile.models?.[0]).toMatchObject({
      roles: ["edit"],
      requestOptions: {
        timeout: 500,
        extraBodyProperties: { folderId: "folder" },
      },
    });
    expect(profile.models?.[0]).not.toHaveProperty("env", expect.anything());
  });

  it("does not rename a new model because another name shares its prefix", () => {
    const profile = yamlProfile([
      { name: "Test Plus", model: "old", provider: "old" },
    ]);
    addModel(model("azure"));
    expect(profile.models?.[1]).toHaveProperty("name", "Test");
  });

  it("handles numbering gaps without changing the source or assigning the wrong JSON role", () => {
    const initial = model("azure");
    const models = [initial, { ...initial, title: "Test (2)" }];
    const input = model("watsonx");
    vi.mocked(editConfigFile).mockImplementationOnce((edit) => {
      const result = edit({ models });
      expect(result.models[2].title).toBe("Test (1)");
      expect(result.experimental?.modelRoles?.inlineEdit).toBe("Test (1)");
    });
    addModel(input, "inlineEdit");
    expect(input.title).toBe("Test");
  });

  it("rejects a missing profile instead of reporting a successful save", () => {
    expect(() => addModel(model("azure"))).toThrow("valid local profile");
  });
});
