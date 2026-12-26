import { describe, expect, it } from "vitest";
import { providers } from "./configs/providers";
import {
  buildModel,
  connectionFields,
  initialValues,
  modelChoices,
  otherProviders,
  providerChoices,
  recommended,
  type ConnectionValues,
} from "./modelConnection";

function provider(id: string) {
  const match = providerChoices.find((p) => p.id === id);
  if (!match) throw new Error("Missing test provider");
  return match;
}

describe("model connection catalog", () => {
  it("keeps compatible APIs distinct and hides only the legacy Yandex alias", () => {
    const ids = [...recommended, ...otherProviders].map((p) => p.id);
    expect(ids.sort()).toEqual(
      Object.keys(providers)
        .filter((key) => key !== "yandexgpt")
        .sort(),
    );
    expect(provider("openai").provider).toBe(
      provider("openai-aiohttp").provider,
    );
    expect(ids).toContain("yandex_gpt");
  });

  it("can build a valid first model for every provider with only its declared fields", () => {
    for (const p of providerChoices) {
      const values = initialValues(p);
      const fields = connectionFields(p);
      expect(new Set(fields.map((f) => f.key)).size).toBe(fields.length);
      for (const field of fields) {
        if (field.required) {
          values[field.key] =
            field.key === "apiBase" ? "https://example.test/" : "sample";
        }
      }
      const choice = modelChoices(p)[0];
      const result = buildModel(p, choice, "test-model", "", values);
      expect(result?.provider, p.id).toBe(p.provider);
      expect(result?.model, p.id).not.toBe("placeholder");
      expect(result?.title, p.id).toBeTruthy();
    }
  });

  it("rejects foreign presets, missing fields, and malformed URLs", () => {
    const azure = provider("azure");
    const preset = modelChoices(azure)[0];
    const valid = {
      apiKey: "test",
      deployment: "test",
      apiBase: "https://example.test",
    };
    expect(
      buildModel(azure, modelChoices(provider("ollama"))[0], "", "", valid),
    ).toBeUndefined();
    for (const apiBase of [
      "",
      "file:///test",
      "example.test",
      "https://a:b@example.test/",
      "http://example.test/?token=mock",
    ]) {
      expect(
        buildModel(azure, preset, "", "", { ...valid, apiBase }),
      ).toBeUndefined();
    }
    expect(
      buildModel(azure, preset, "", "", { ...valid, deployment: " " }),
    ).toBeUndefined();
  });

  it("never carries credentials, hidden options or title overrides to a local preset", () => {
    const local = provider("ollama");
    const result = buildModel(local, modelChoices(local)[0], "", "", {
      apiKey: "not-for-ollama",
      folderId: "another-provider",
      "completionOptions.temperature": "0",
      "completionOptions.topK": "42",
    });
    expect(result).toMatchObject({
      provider: "ollama",
      model: "AUTODETECT",
      title: "Ollama",
      completionOptions: { temperature: 0, topK: 42 },
    });
    expect(result).not.toHaveProperty("apiKey");
    expect(result).not.toHaveProperty("requestOptions");
    expect(result).not.toHaveProperty("completionOptions.temperature", "0");
  });

  it("validates optional parameters and retains a folder ID in request options", () => {
    const yandex = provider("yandex_gpt");
    const values: ConnectionValues = { apiKey: " test ", folderId: " folder " };
    const create = (overrides: ConnectionValues) =>
      buildModel(yandex, modelChoices(yandex)[0], "", "  My model  ", {
        ...values,
        ...overrides,
      });
    expect(create({})).toMatchObject({
      title: "My model",
      apiKey: "test",
      requestOptions: { extraBodyProperties: { folderId: "folder" } },
    });
    expect(create({ contextLength: "0" })).toBeUndefined();
    expect(create({ "completionOptions.topK": "2.5" })).toBeUndefined();
    expect(create({ "completionOptions.temperature": "1.1" })).toBeUndefined();
    expect(create({ "completionOptions.topP": "NaN" })).toBeUndefined();
    expect(create({ folderId: " " })).toBeUndefined();
  });

  it.each(["anthropic", "openrouter"])(
    "supports manual %s IDs without a fake model",
    (key) => {
      const item = provider(key);
      const choice = modelChoices(item)[0];
      expect(choice.id).toBe("");
      const values = { apiKey: "fake" };
      expect(buildModel(item, choice, "", "", values)).toBeUndefined();
      expect(buildModel(item, choice, " org/model ", "", values)).toMatchObject(
        {
          model: "org/model",
          title: "org/model",
        },
      );
    },
  );
});
