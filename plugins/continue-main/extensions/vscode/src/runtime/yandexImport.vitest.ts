import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import YAML from "yaml";

import type { LLMOptions, XynapseConfig } from "../../../../core/index";
import { browserConfig } from "../../../../core/config/browserConfig";
import { importYandexCloudModels } from "../../../../core/config/yandexCloud";
import YandexGpt from "../../../../core/llm/llms/YandexGpt";
import { planResolvedRuntimeModel } from "../runtimeModel";
import { planSelectedEnvironmentLaunch } from "./environmentPlan";
import { serializeManagedEnvironment } from "./managedEnvironment";

const latestUri = "gpt://chosen/qwen3/latest";
const exactUri = "gpt://chosen/yandexgpt-5.1";
const official = "https://ai.api.cloud.yandex.net/v1";
const inherited = {
  YANDEX_API_KEY: "synthetic-host-key",
  YANDEX_BASE_URL: "https://previous.invalid",
  YANDEX_FOLDER_ID: "unrelated",
};

afterEach(() => vi.unstubAllEnvs());

async function verifyRouting(
  options: LLMOptions,
  uri: string,
  endpoint = official,
) {
  const model = new YandexGpt(options);
  const config = {
    selectedModelByRole: { chat: model },
    modelsByRole: { chat: [model] },
    contextProviders: [],
    mcpServerStatuses: [],
    slashCommands: [],
  } as unknown as XynapseConfig;
  const display = browserConfig(config, false, []);
  expect(display.selectedModelByRole.chat).toMatchObject({
    model: model.model,
    title: model.title,
    apiKeyEmpty: false,
  });
  const panel = JSON.stringify(display);
  expect(panel).not.toContain(inherited.YANDEX_API_KEY);
  expect(panel).not.toMatch(
    /YANDEX_API_KEY|folderId|profileFolders|keyReference|requestOptions/,
  );
  const native = planResolvedRuntimeModel(config, {}, undefined, inherited);
  expect(native).toMatchObject({
    model: "yandex/" + uri,
    env: {
      YANDEX_API_KEY: inherited.YANDEX_API_KEY,
      YANDEX_FOLDER_ID: "chosen",
      YANDEX_BASE_URL: endpoint,
    },
  });
  const environment = await planSelectedEnvironmentLaunch(
    {
      action: "startServer",
      environmentProvider: model.providerName,
      environmentModel: model.model,
      environmentModelTitle: model.title,
    },
    async () => config,
    inherited,
  );
  expect(environment).toMatchObject({
    ok: true,
    bridge: {
      modelUri: uri,
      folderId: "chosen",
      apiKey: inherited.YANDEX_API_KEY,
      baseUrl: endpoint,
    },
  });
  if (!environment?.ok) throw new Error("Missing synthetic bridge plan");
  const persisted = serializeManagedEnvironment(
    {},
    environment.provider,
    environment.values,
  );
  expect(persisted).not.toContain(inherited.YANDEX_API_KEY);
  expect(persisted).not.toContain(inherited.YANDEX_BASE_URL);
  expect(JSON.stringify(environment.values)).not.toContain(
    inherited.YANDEX_API_KEY,
  );
}

describe("Yandex profile handoff", () => {
  it.each([
    ["json", latestUri],
    ["yaml", latestUri],
    ["json", exactUri],
    ["yaml", exactUri],
  ])(
    "keeps a %s import of %s usable by the model, native runner and Environment",
    async (extension, uri) => {
      vi.stubEnv("YANDEX_API_KEY", inherited.YANDEX_API_KEY);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xynapse-import-"));
      const file = path.join(dir, "config." + extension);
      try {
        fs.writeFileSync(file, '\uFEFF{"models":[]}');
        const result = await importYandexCloudModels(
          { useEnvironmentApiKey: true, folderId: "chosen" },
          () => file,
          vi
            .fn<typeof fetch>()
            .mockResolvedValue(
              new Response(JSON.stringify({ data: [{ id: uri }] })),
            ),
        );
        expect(result.ok).toBe(true);
        const raw = fs.readFileSync(file, "utf8");
        expect(raw).not.toContain(inherited.YANDEX_API_KEY);
        const model = (extension === "yaml" ? YAML.parse(raw) : JSON.parse(raw))
          .models[0];
        expect(model.apiKey).toBe("$YANDEX_API_KEY");
        expect(model.model).toBe(uri);
        await verifyRouting(
          { ...model, title: model.title ?? model.name },
          uri,
        );
      } finally {
        fs.rmSync(file, { force: true });
        fs.rmdirSync(dir);
      }
    },
  );

  it.each([official, "http://127.0.0.1:1234/v1"])(
    "keeps the explicit folder from Single model at the selected server %s",
    async (apiBase) => {
      await verifyRouting(
        {
          model: "qwen3",
          title: "Test model",
          apiKey: "$YANDEX_API_KEY",
          apiBase,
          requestOptions: { extraBodyProperties: { folderId: "chosen" } },
        } as LLMOptions,
        latestUri,
        apiBase,
      );
    },
  );
});
