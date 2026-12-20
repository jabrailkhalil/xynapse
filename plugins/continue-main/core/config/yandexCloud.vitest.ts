import fs from "fs";
import os from "os";
import path from "path";
import YAML from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  importYandexCloudModels,
  parseYandexModels,
  type YandexCloudCredentials,
  YANDEX_CLOUD_API_BASE,
} from "./yandexCloud";

const credentials = { apiKey: "test-only-api-key", folderId: "test-folder" };
const fromEnvironment = {
  folderId: credentials.folderId,
  useEnvironmentApiKey: true,
} as const;
const hostKey = "host-only-credential";
const directories: string[] = [];
function configFile(
  content = "name: Local\nversion: 1.0.0\nschema: v1\nmodels: []\n",
  extension = "yaml",
) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "xynapse-yandex-test-"),
  );
  directories.push(directory);
  const file = path.join(directory, `config.${extension}`);
  fs.writeFileSync(file, content);
  return file;
}
const ids = ["deepseek-v4-flash/latest", "qwen3.6-35b-a3b/latest"];
function modelsFetch(modelIds = ids) {
  return vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        data: modelIds.map((id) => ({
          id: `gpt://${credentials.folderId}/${id}`,
        })),
      }),
    ),
  );
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    // Only remove absolute temporary directories created by this test.
    if (
      path.dirname(directory) !== os.tmpdir() ||
      !path.basename(directory).startsWith("xynapse-yandex-test-")
    )
      throw new Error("Invalid test directory");
    fs.rmSync(directory, { recursive: true, force: true });
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Yandex Cloud credentials and profile changes", () => {
  it.each(["json", "yaml"])(
    "keeps a revisionless URI separate from the legacy short ID and /latest in %s",
    async (extension) => {
      vi.stubEnv("YANDEX_API_KEY", hostKey);
      const id = "yandexgpt-5.1";
      const uri = "gpt://test-folder/" + id;
      const titleKey = extension === "yaml" ? "name" : "title";
      const file = configFile(
        JSON.stringify({
          models: [
            {
              [titleKey]: "Existing short ID",
              provider: "yandex_gpt",
              model: id,
              folderId: credentials.folderId,
              apiKey: "retired-credential",
            },
          ],
        }),
        extension,
      );
      for (const added of [1, 0]) {
        const result = await importYandexCloudModels(
          fromEnvironment,
          () => file,
          modelsFetch([id, id + "/latest"]),
        );
        expect(result).toMatchObject({ ok: true, added, updated: 2 - added });
        const raw = fs.readFileSync(file, "utf8");
        const saved = extension === "yaml" ? YAML.parse(raw) : JSON.parse(raw);
        expect(saved.models).toHaveLength(2);
        expect(saved.models[0]).toMatchObject({
          [titleKey]: "Existing short ID",
          model: uri + "/latest",
          apiKey: "$YANDEX_API_KEY",
        });
        expect(saved.models[1]).toMatchObject({
          model: uri,
          apiKey: "$YANDEX_API_KEY",
        });
      }
    },
  );

  it.each(["json", "yaml"])(
    "saves only the host reference in a BOM-prefixed %s profile",
    async (extension) => {
      vi.stubEnv("YANDEX_API_KEY", " " + hostKey + " ");
      vi.stubEnv("YANDEX_BASE_URL", "https://previous.invalid");
      const yaml = extension === "yaml";
      const profile = {
        name: "Local",
        version: "1.0.0",
        models: [
          {
            [yaml ? "name" : "title"]: "Selected",
            model: "deepseek-v4-flash",
            provider: "yandex_gpt",
            apiKey: "retired-credential",
            requestOptions: {
              extraBodyProperties: { folderId: credentials.folderId },
            },
          },
        ],
      };
      const file = configFile(
        "\uFEFF" + (yaml ? YAML.stringify(profile) : JSON.stringify(profile)),
        extension,
      );
      const getPath = () => file;
      const fetcher = modelsFetch();
      const result = await importYandexCloudModels(
        fromEnvironment,
        getPath,
        fetcher,
      );
      expect(fetcher).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledWith(
        "https://ai.api.cloud.yandex.net/v1/models",
        expect.objectContaining({
          redirect: "error",
          headers: {
            Authorization: "Api-Key " + hostKey,
            "x-project": credentials.folderId,
            "x-folder-id": credentials.folderId,
          },
        }),
      );
      expect(result).toMatchObject({ ok: true, added: 1, updated: 1 });
      expect(JSON.stringify(result)).not.toMatch(
        /host-only|retired-credential|YANDEX_API_KEY/,
      );
      const saved = fs.readFileSync(file, "utf8");
      expect(saved).not.toMatch(/host-only|retired-credential/);
      const parsed = yaml ? YAML.parse(saved) : JSON.parse(saved);
      expect(parsed.models).toHaveLength(2);
      for (const model of parsed.models) {
        expect(model.apiKey).toBe("$YANDEX_API_KEY");
        expect(model.apiBase).toBe(YANDEX_CLOUD_API_BASE);
      }

      vi.stubEnv("YANDEX_API_KEY", "rotated-credential");
      const rotated = modelsFetch();
      const replace = vi.spyOn(fs, "renameSync");
      const next = await importYandexCloudModels(
        fromEnvironment,
        getPath,
        rotated,
      );
      expect(next).toMatchObject({ ok: true, added: 0, updated: 2 });
      expect(rotated.mock.calls[0][1]?.headers).toHaveProperty(
        "Authorization",
        "Api-Key rotated-credential",
      );
      expect(fs.readFileSync(file, "utf8")).toBe(saved);
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "", "   "])(
    "does not consult the profile or its .env when the host key is missing (%s)",
    async (missing) => {
      vi.stubEnv("YANDEX_API_KEY", missing);
      vi.stubEnv("XYNAPSE_YANDEX_API_KEY", "other-credential");
      const file = configFile();
      const root = path.dirname(file);
      vi.stubEnv("XYNAPSE_GLOBAL_DIR", root);
      fs.writeFileSync(
        path.join(root, ".env"),
        "YANDEX_API_KEY=profile-only\n",
      );
      const getPath = vi.fn(() => file);
      const fetcher = modelsFetch();
      expect(
        await importYandexCloudModels(fromEnvironment, getPath, fetcher),
      ).toEqual({
        ok: false,
        message:
          "YANDEX_API_KEY is not set. Set it in the IDE host environment and restart the editor.",
      });
      expect(fetcher).not.toHaveBeenCalled();
      expect(getPath).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...fromEnvironment, apiKey: credentials.apiKey },
    { ...fromEnvironment, apiBase: "https://previous.invalid" },
    { ...fromEnvironment, variable: "OTHER_TOKEN" },
    { ...fromEnvironment, useEnvironmentApiKey: "OTHER_TOKEN" },
    { ...credentials, apiKey: "$YANDEX_API_KEY" },
    { ...credentials, apiKey: "$OTHER_TOKEN" },
    { ...credentials, url: "https://previous.invalid" },
    { ...fromEnvironment, folderId: "test-folder\nother" },
  ])(
    "rejects ambiguous or configurable key sources before transport (#%#)",
    async (input) => {
      vi.stubEnv("YANDEX_API_KEY", hostKey);
      const fetcher = modelsFetch();
      const getPath = vi.fn();
      const result = await importYandexCloudModels(
        input as YandexCloudCredentials,
        getPath,
        fetcher,
      );
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toMatch(
        /host-only|previous.invalid|OTHER_TOKEN/,
      );
      expect(fetcher).not.toHaveBeenCalled();
      expect(getPath).not.toHaveBeenCalled();
    },
  );

  it("rejects nested environment references and never renders a provider echo", async () => {
    const getPath = vi.fn();
    const fetcher = modelsFetch();
    vi.stubEnv("YANDEX_API_KEY", "$OTHER_TOKEN");
    expect(
      (await importYandexCloudModels(fromEnvironment, getPath, fetcher)).ok,
    ).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubEnv("YANDEX_API_KEY", hostKey);
    for (const response of [
      modelsFetch([hostKey + "/latest"]),
      vi.fn<typeof fetch>().mockRejectedValue(new Error(hostKey)),
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(hostKey, { status: 401 })),
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(hostKey, {
          status: 307,
          headers: { Location: "https://previous.invalid" },
        }),
      ),
    ]) {
      const result = await importYandexCloudModels(
        fromEnvironment,
        getPath,
        response,
      );
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(hostKey);
      expect(response).toHaveBeenCalledTimes(1);
    }
    expect(getPath).not.toHaveBeenCalled();
  });

  it.each([
    "Authorization",
    "X-API-Key",
    "x-folder-id",
    "X-PROJECT",
    "Proxy-Authorization",
    "Host",
    "verifySsl",
  ])(
    "keeps the original profile untouched with conflicting global %s",
    async (key) => {
      vi.stubEnv("YANDEX_API_KEY", hostKey);
      const requestOptions =
        key === "verifySsl"
          ? { verifySsl: false }
          : { headers: { [key]: "retired-credential" } };
      const source = YAML.stringify({ models: [], requestOptions });
      const file = configFile(source);
      const result = await importYandexCloudModels(
        fromEnvironment,
        () => file,
        modelsFetch(),
      );
      expect(result).toMatchObject({
        ok: false,
        message: expect.stringContaining("shared requestOptions"),
      });
      expect(JSON.stringify(result)).not.toMatch(
        /host-only|retired-credential/,
      );
      expect(fs.readFileSync(file, "utf8")).toBe(source);
    },
  );

  it("preserves corporate proxy authentication, harmless headers and explicit TLS validation", async () => {
    vi.stubEnv("YANDEX_API_KEY", hostKey);
    const requestOptions = {
      proxy: "http://synthetic:proxy-password@proxy.invalid:8080",
      headers: { "User-Agent": "Xynapse", "X-Custom": "marker" },
      verifySsl: true,
    };
    const file = configFile(YAML.stringify({ models: [], requestOptions }));
    const result = await importYandexCloudModels(
      fromEnvironment,
      () => file,
      modelsFetch(),
    );
    expect(result).toMatchObject({ ok: true, usesProxy: true });
    expect(JSON.stringify(result)).not.toMatch(
      /host-only|proxy-password|proxy.invalid/,
    );
    expect(YAML.parse(fs.readFileSync(file, "utf8")).requestOptions).toEqual(
      requestOptions,
    );
  });

  it("leaves lookalike providers and custom transports intact and reuses a separate official entry", async () => {
    vi.stubEnv("YANDEX_API_KEY", hostKey);
    const original = {
      name: "DeepSeek V4 Flash",
      provider: "yandex_gpt",
      apiKey: "retired-credential",
      model: "gpt://test-folder/deepseek-v4-flash/latest",
      apiBase: "https://ai.api.cloud.yandex.net.previous.invalid/v1",
    };
    const models = [
      original,
      {
        ...original,
        name: "Other",
        provider: "not-yandex",
        apiBase: YANDEX_CLOUD_API_BASE,
      },
      {
        ...original,
        name: "Hidden",
        apiBase: YANDEX_CLOUD_API_BASE,
        requestOptions: {
          headers: { AUTHORIZATION: "Bearer retired-credential" },
        },
      },
      {
        ...original,
        name: "Duplicate",
        apiBase: YANDEX_CLOUD_API_BASE,
        requestOptions: { headers: { "X-Custom": "retired-credential" } },
      },
      {
        ...original,
        name: "Alternate",
        apiBase: YANDEX_CLOUD_API_BASE,
        actualApiKey: "retired-credential",
      },
    ];
    const file = configFile(YAML.stringify({ models }));
    for (const added of [1, 0]) {
      const result = await importYandexCloudModels(
        fromEnvironment,
        () => file,
        modelsFetch([ids[0]]),
      );
      expect(result).toMatchObject({
        ok: true,
        added,
        updated: 1 - added,
        preserved: 4,
      });
      expect(JSON.stringify(result)).not.toMatch(
        /host-only|retired-credential|previous.invalid/,
      );
      const saved = YAML.parse(fs.readFileSync(file, "utf8")).models;
      expect(saved.slice(0, models.length)).toEqual(models);
      expect(saved).toHaveLength(models.length + 1);
      expect(saved.at(-1)).toMatchObject({
        name: "DeepSeek V4 Flash (Yandex Cloud 2)",
        apiBase: YANDEX_CLOUD_API_BASE,
        apiKey: "$YANDEX_API_KEY",
      });
      expect(JSON.stringify(saved.at(-1))).not.toMatch(
        /host-only|retired-credential|headers|actualApiKey/,
      );
    }
  });

  it("does not choose between two manually named profiles for the same model", async () => {
    vi.stubEnv("YANDEX_API_KEY", hostKey);
    const models = ["Personal", "Team"].map((name) => ({
      name,
      model: "gpt://test-folder/deepseek-v4-flash/latest",
      provider: "yandex_gpt",
      apiBase: YANDEX_CLOUD_API_BASE,
      apiKey: name + "-retired",
    }));
    const file = configFile(YAML.stringify({ models }));
    for (const added of [1, 0]) {
      const result = await importYandexCloudModels(
        fromEnvironment,
        () => file,
        modelsFetch([ids[0]]),
      );
      expect(result).toMatchObject({ ok: true, added, preserved: 2 });
      const saved = YAML.parse(fs.readFileSync(file, "utf8")).models;
      expect(saved.slice(0, 2)).toEqual(models);
      expect(saved).toHaveLength(3);
      expect(saved[2]).toMatchObject({
        name: "DeepSeek V4 Flash",
        apiKey: "$YANDEX_API_KEY",
      });
    }
  });
});

describe("Yandex Cloud bulk import", () => {
  it("keeps exact chat revisions, removes duplicate IDs and ignores other folders and modalities", () => {
    const payload = {
      data: [
        { id: "gpt://test-folder/qwen3.6-35b-a3b/latest" },
        { id: "gpt://test-folder/qwen3.6-35b-a3b/latest" },
        { id: "gpt://test-folder/custom-model/rc" },
        { id: "gpt://another-folder/private/latest" },
        { id: "emb://test-folder/text-embeddings/latest" },
        { id: "gpt://test-folder/invalid model/latest" },
        { id: "gpt://test-folder/invalid//latest" },
        { id: "gpt://test-folder/invalid/" },
        { id: "gpt://test-folder/../latest" },
        null,
      ],
    };
    expect(parseYandexModels(payload, credentials.folderId)).toEqual([
      { id: "custom-model/rc", name: "custom-model (rc)" },
      { id: "qwen3.6-35b-a3b/latest", name: "Qwen3.6 35B" },
    ]);
  });

  it("imports all discovered chat models with credentials and URIs usable by the native runtime", async () => {
    const file = configFile();
    const fetcher = modelsFetch();
    const result = await importYandexCloudModels(
      credentials,
      () => file,
      fetcher,
    );
    expect(result).toMatchObject({ ok: true, added: 2, updated: 0 });
    expect(fetcher).toHaveBeenCalledWith(
      `${YANDEX_CLOUD_API_BASE}/models`,
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({
          Authorization: `Api-Key ${credentials.apiKey}`,
          "x-folder-id": credentials.folderId,
        }),
      }),
    );
    const saved = YAML.parse(fs.readFileSync(file, "utf8"));
    expect(saved.models).toHaveLength(2);
    for (const model of saved.models) {
      expect(model.apiKey).toBe(credentials.apiKey);
      expect(model.apiBase).toBe(YANDEX_CLOUD_API_BASE);
      expect(model.model).toMatch(/^gpt:\/\/test-folder\/[^\s${}]+\/latest$/);
      expect(model.roles).toEqual(["chat", "edit", "apply"]);
      expect(model.requestOptions.extraBodyProperties.folderId).toBe(
        credentials.folderId,
      );
    }
    expect(JSON.stringify(result)).not.toContain(credentials.apiKey);
    expect(JSON.stringify(result)).not.toContain(credentials.folderId);
  });

  it("updates short IDs and rotates the key without duplicates or changing other models", async () => {
    const unrelated = {
      name: "Elsewhere",
      model: "deepseek-v4-flash",
      provider: "deepseek",
      apiKey: "unrelated-test-key",
    };
    const file = configFile(
      YAML.stringify({
        name: "Local",
        models: [
          unrelated,
          {
            name: "My coding model",
            provider: "yandexgpt",
            model: "deepseek-v4-flash",
            apiKey: "old-test-key",
            requestOptions: {
              timeout: 60000,
              extraBodyProperties: { folderId: credentials.folderId },
            },
            roles: ["summarize"],
            defaultCompletionOptions: { temperature: 0.2 },
          },
        ],
        rules: ["Keep this rule"],
      }),
    );
    await importYandexCloudModels(credentials, () => file, modelsFetch());
    const again = await importYandexCloudModels(
      { ...credentials, apiKey: "rotated-test-key" },
      () => file,
      modelsFetch(),
    );
    expect(again).toMatchObject({ ok: true, added: 0, updated: 2 });
    const saved = YAML.parse(fs.readFileSync(file, "utf8"));
    expect(saved.models).toHaveLength(3);
    expect(saved.models[0]).toEqual(unrelated);
    expect(saved.models[1]).toMatchObject({
      name: "My coding model",
      apiKey: "rotated-test-key",
      requestOptions: { timeout: 60000 },
      defaultCompletionOptions: { temperature: 0.2 },
      roles: ["summarize", "chat", "edit", "apply"],
    });
    expect(saved.rules).toEqual(["Keep this rule"]);
  });

  it("supports legacy JSON configuration and unique display names", async () => {
    const file = configFile(
      '{\n// User setting\n"models":[{"title":"DeepSeek V4 Flash","provider":"deepseek","model":"deepseek-chat"}],"allowAnonymousTelemetry":false\n}',
      "json",
    );
    await importYandexCloudModels(credentials, () => file, modelsFetch());
    const again = await importYandexCloudModels(
      credentials,
      () => file,
      modelsFetch(),
    );
    expect(again).toMatchObject({ ok: true, added: 0, updated: 2 });
    const saved = fs.readFileSync(file, "utf8");
    expect(saved).toContain("// User setting");
    expect(saved).toContain("DeepSeek V4 Flash (Yandex Cloud 2)");
    expect(saved).toContain('"allowAnonymousTelemetry": false');
  });

  it.each([401, 403, 429, 500])(
    "keeps config intact and hides response bodies for HTTP %s",
    async (status) => {
      const file = configFile();
      const before = fs.readFileSync(file, "utf8");
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(credentials.apiKey, { status }));
      const result = await importYandexCloudModels(
        credentials,
        () => file,
        fetcher,
      );
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(credentials.apiKey);
      expect(fs.readFileSync(file, "utf8")).toBe(before);
    },
  );

  it.each(["invalid json", '{"data":[]}'])(
    "does not write on an empty or malformed API result",
    async (body) => {
      const getPath = vi.fn();
      const result = await importYandexCloudModels(
        credentials,
        getPath,
        vi.fn<typeof fetch>().mockResolvedValue(new Response(body)),
      );
      expect(result.ok).toBe(false);
      expect(getPath).not.toHaveBeenCalled();
    },
  );

  it("does not leak a transport exception even if it starts with the provider name", async () => {
    const result = await importYandexCloudModels(
      credentials,
      vi.fn(),
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error(`Yandex Cloud ${credentials.apiKey}`)),
    );
    expect(result).toEqual({
      ok: false,
      message:
        "Could not connect to Yandex Cloud. Check your connection and try again.",
    });
  });

  it("rejects unresolved placeholders before any request", async () => {
    const fetcher = modelsFetch();
    const result = await importYandexCloudModels(
      { ...credentials, folderId: "${{ secrets.YANDEX_FOLDER_ID }}" },
      vi.fn(),
      fetcher,
    );
    expect(result.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves a malformed local config without exposing its contents", async () => {
    const source = `models: [\napiKey: ${credentials.apiKey}`;
    const file = configFile(source);
    const result = await importYandexCloudModels(
      credentials,
      () => file,
      modelsFetch(),
    );
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(credentials.apiKey);
    expect(fs.readFileSync(file, "utf8")).toBe(source);
  });

  it("stops a stalled request after the connection timeout", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    const pending = importYandexCloudModels(credentials, vi.fn(), fetcher);
    await vi.advanceTimersByTimeAsync(20000);
    expect(await pending).toEqual({
      ok: false,
      message: "Yandex Cloud connection timed out. Try again.",
    });
  });
});
