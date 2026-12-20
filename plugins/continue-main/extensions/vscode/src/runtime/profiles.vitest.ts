import { describe, expect, it, vi } from "vitest";
import {
  planResolvedRuntimeModel,
  toYandexOpenAiModelUri,
} from "../runtimeModel";
import { discoverEnvironmentValues } from "./environmentProfiles";
import {
  planEnvironmentLaunch,
  planSelectedEnvironmentLaunch,
  savedBridgeRequest,
} from "./environmentPlan";
import {
  describeManagedEnvironment,
  parseDotEnvText,
  serializeManagedEnvironment,
} from "./managedEnvironment";
import {
  ENVIRONMENT_SUPPORTED_PROVIDERS,
  findEnvironmentProvider,
  formatEnvironmentModelRef,
} from "./providers";

describe("runtime profile boundaries", () => {
  it.each([
    [
      "deepseek",
      "OPENAI_API_KEY",
      "DEEPSEEK_API_KEY",
      "https://api.deepseek.com/v1",
    ],
    ["kimi", "DASHSCOPE_API_KEY", "KIMI_API_KEY", "https://api.moonshot.cn/v1"],
    [
      "kimi",
      "DASHSCOPE_API_KEY",
      "MOONSHOT_API_KEY",
      "https://api.moonshot.cn/v1",
    ],
  ])(
    "separates %s provider keys from protocol credentials",
    (provider, protocolKey, ownKey, endpoint) => {
      const config = { models: [{ provider, model: "test" }] };
      const stale = {
        OPENAI_API_KEY: "test-wrong",
        DASHSCOPE_API_KEY: "test-wrong",
      };
      const missing = planResolvedRuntimeModel(config, {}, undefined, stale)!;
      expect(missing.env[protocolKey]).toBe("");
      expect(Object.values(missing.env)).not.toContain("test-wrong");
      const plan = planResolvedRuntimeModel(config, {}, undefined, {
        ...stale,
        [ownKey]: "test-right",
      })!;
      expect(plan.env[protocolKey]).toBe("test-right");
      expect(plan.env[ownKey]).toBe("");
      expect(plan.env[protocolKey.replace("API_KEY", "BASE_URL")]).toBe(
        endpoint,
      );
    },
  );

  it.each([
    ["openai", "OPENAI_API_KEY", "https://api.deepseek.com/v1"],
    ["anthropic", "ANTHROPIC_API_KEY", "https://other.invalid/v1"],
    ["dashscope", "DASHSCOPE_API_KEY", "https://api.moonshot.cn/v1"],
  ])(
    "requires explicit credentials on custom %s endpoints",
    (provider, key, apiBase) => {
      const profile = { provider, model: "test", apiBase };
      const inherited = {
        [key]: "test-wrong",
        ANTHROPIC_AUTH_TOKEN: "test-wrong",
        EXPLICIT: "test-right",
      };
      const plan = planResolvedRuntimeModel(
        { models: [profile] },
        {},
        undefined,
        inherited,
      )!;
      expect(plan.env[key]).toBe("");
      expect(plan.env.ANTHROPIC_AUTH_TOKEN).toBe("");
      const explicit = planResolvedRuntimeModel(
        { models: [{ ...profile, apiKey: "$EXPLICIT" }] },
        {},
        undefined,
        inherited,
      )!;
      expect(explicit.env[key]).toBe("test-right");
    },
  );

  it("ranks title matches before model IDs, including roles and aliases", () => {
    const current = {
      title: "Current",
      model: "Shared",
      provider: "OpenAI",
      apiKey: "test-current",
    };
    const target = {
      title: "Shared",
      model: "gpt-x",
      providerName: "OpenAI-Compatible",
      actualApiKey: "$TARGET",
    };
    const result = planResolvedRuntimeModel(
      {
        selectedModelByRole: { chat: current },
        models: [null, 4, "bad"],
        modelsByRole: { chat: [current, target] },
      },
      { modelTitle: "Shared", provider: "openai" },
      undefined,
      { TARGET: "test-target" },
    );
    expect(result?.model).toBe("openai/gpt-x");
    expect(result?.env.OPENAI_API_KEY).toBe("test-target");
  });

  it("will not resolve missing explicit aliases from inherited provider credentials", () => {
    const profile = { model: "gpt-x", provider: "openai", apiKey: "$ABSENT" };
    expect(() =>
      planResolvedRuntimeModel({ models: [profile] }, {}, undefined, {
        ABSENT: "   ",
        OPENAI_API_KEY: "test-other",
      }),
    ).toThrow("unresolved");
    const plan = planEnvironmentLaunch(
      { identity: { environmentProvider: "open_router" }, apiKey: "$ABSENT" },
      {},
      { OPENROUTER_API_KEY: "test-other" },
      {},
    );
    expect(plan.ok).toBe(false);
    expect(JSON.stringify(plan)).not.toContain("test-other");
  });

  it("validates the folder for both Yandex routes", () => {
    expect(toYandexOpenAiModelUri("gpt:///test/latest", "f")).toBe(
      "gpt://f/test/latest",
    );
    expect(
      toYandexOpenAiModelUri("gpt://other/test/latest", "f"),
    ).toBeUndefined();
    expect(toYandexOpenAiModelUri("test//latest", "f")).toBeUndefined();
    const profile = {
      model: "gpt:///test/latest",
      provider: "Yandex GPT",
      folderId: "f",
    };
    expect(
      planResolvedRuntimeModel({ models: [profile] }, {}, undefined, {})?.model,
    ).toBe("yandex/gpt://f/test/latest");
    expect(() =>
      planResolvedRuntimeModel(
        { models: [profile] },
        {},
        "yandex/gpt://other/test/latest",
        {},
      ),
    ).toThrow("do not match");
  });

  it("retains the webview provider order and canonical default refs", () => {
    expect(ENVIRONMENT_SUPPORTED_PROVIDERS).toEqual([
      "nvidia_nim",
      "open_router",
      "deepseek",
      "lmstudio",
      "llamacpp",
      "ollama",
      "kimi",
      "wafer",
      "opencode",
      "zai",
      "fireworks",
    ]);
    for (const id of ENVIRONMENT_SUPPORTED_PROVIDERS) {
      const provider = findEnvironmentProvider(id)!;
      expect(formatEnvironmentModelRef(provider, provider.defaultModel)).toBe(
        provider.defaultModel,
      );
    }
  });

  it.each([
    ["Open Router", "open_router"],
    ["open-router", "open_router"],
    ["LM Studio", "lmstudio"],
    ["llama.cpp", "llamacpp"],
    ["NVIDIA-NIM", "nvidia_nim"],
    ["Z.ai", "zai"],
  ])("maps %s without replacing the host by the upstream model", (name, id) => {
    const plan = planEnvironmentLaunch(
      {
        identity: {
          environmentProvider: name,
          environmentModel: "deepseek/Flash",
        },
        apiKey: "test-key",
      },
      {},
      {},
      {},
    );
    expect(plan).toMatchObject({
      ok: true,
      provider: { id },
      values: { model: id + "/deepseek/Flash" },
    });
  });

  it("rejects unsupported explicit providers even for recognized upstream models", () => {
    for (const provider of ["my-openrouter", "gigachat", "other"]) {
      const plan = planEnvironmentLaunch(
        {
          identity: { provider, environmentModel: "deepseek/local" },
          apiKey: "test-private",
        },
        {},
        {},
        {},
      );
      expect(plan.ok).toBe(false);
      expect(JSON.stringify(plan)).not.toContain("test-private");
    }
  });

  it("handles cyclic configuration and selects the requested credential only for its host", () => {
    const configs: unknown[] = [
      {
        provider: "open_router",
        model: "deepseek/First",
        apiKey: "test-first",
      },
      { provider: "Open Router", model: "deepseek/Other", apiKey: "$ROUTER" },
      {
        provider: "yandex",
        model: "gpt://f/deepseek/latest",
        apiKey: "test-yandex",
      },
      { provider: "other", model: "deepseek/test", apiKey: "test-other" },
      { with: { KIMI_API_KEY: "test-kimi", UNKNOWN_KEY: "test-hidden" } },
    ];
    configs.push(configs);
    const discovered = discoverEnvironmentValues(
      configs,
      { ROUTER: "test-selected" },
      { environmentModel: "deepseek/Other" },
    );
    expect(discovered).toEqual({
      OPENROUTER_API_KEY: "test-selected",
      KIMI_API_KEY: "test-kimi",
    });
    expect(
      discoverEnvironmentValues(configs, {
        OPENROUTER_API_KEY: "test-inherited",
      }),
    ).toEqual({ KIMI_API_KEY: "test-kimi" });
  });

  it("never fills a missing folder from a second Yandex profile", () => {
    const profiles = [
      { provider: "yandex", title: "Selected", apiKey: "test-first" },
      {
        provider: "yandex_gpt",
        title: "Other",
        apiKey: "test-second",
        folderId: "different",
      },
    ];
    const request = {
      environmentProvider: "yandex",
      environmentModelTitle: "Selected",
      environmentModel: "test",
    };
    const discovered = discoverEnvironmentValues(
      profiles,
      {},
      request,
      "yandex",
    );
    expect(discovered).toEqual({ YANDEX_API_KEY: "test-first" });
    expect(
      planEnvironmentLaunch({ identity: request }, discovered, {}, {}).ok,
    ).toBe(false);
  });

  it("does not route an explicitly selected Yandex key to another profile's endpoint", () => {
    const request = {
      identity: { environmentProvider: "yandex", environmentModel: "example" },
      folderId: "test",
      apiKey: "test-current",
    };
    const stale = {
      YANDEX_BASE_URL: "https://other.invalid/v1",
      YANDEX_API_KEY: "test-other",
    };
    const plan = planEnvironmentLaunch(request, stale, {}, {});
    expect(plan).toMatchObject({
      ok: true,
      bridge: {
        apiKey: "test-current",
        baseUrl: "https://ai.api.cloud.yandex.net/v1",
      },
    });
    const same = planEnvironmentLaunch(
      { ...request, apiKey: undefined },
      stale,
      {},
      {},
    );
    expect(same).toMatchObject({
      ok: true,
      bridge: { apiKey: "test-other", baseUrl: "https://other.invalid/v1" },
    });
  });

  it("keeps the bridge key out of managed values across a restart", () => {
    const profile = {
      provider: "yandex",
      title: "Chosen",
      requestOptions: { extraBodyProperties: { folderId: "f" } },
      apiKey: "test-private",
    };
    const request = {
      environmentProvider: "yandex",
      environmentModelTitle: "Chosen",
      environmentModel: "test",
    };
    const discovered = discoverEnvironmentValues(
      [profile],
      {},
      request,
      "yandex",
    );
    const plan = planEnvironmentLaunch(
      { identity: request },
      discovered,
      {},
      {},
    );
    if (!plan.ok) throw new Error(plan.message);
    expect(plan.bridge?.modelUri).toBe("gpt://f/test/latest");
    const raw = serializeManagedEnvironment({}, plan.provider, plan.values);
    expect(raw).not.toContain("test-private");
    const saved = parseDotEnvText(raw);
    expect(savedBridgeRequest(saved)).toEqual(request);
    expect(
      savedBridgeRequest({
        ...saved,
        XYNAPSE_SOURCE_MODEL: "Xynapse Bridge in title",
      }),
    ).toBeUndefined();
  });
});

describe("managed environment file", () => {
  it("round trips quoted values, literal slashes and newlines without creating assignments", () => {
    const provider = findEnvironmentProvider("openrouter")!;
    const values = {
      model: "open_router/a",
      apiKey: 'test-\\x\\n"=quoted"',
      sourceLabel: 'one\r\nEXTRA="two"',
    };
    const text = serializeManagedEnvironment(
      { CUSTOM: "C:\\temp\\test" },
      provider,
      values,
    );
    const parsed = parseDotEnvText(text);
    expect(parsed.OPENROUTER_API_KEY).toBe(values.apiKey);
    expect(parsed.XYNAPSE_SOURCE_MODEL).toBe(values.sourceLabel);
    expect(parsed.CUSTOM).toBe("C:\\temp\\test");
    expect(parsed.EXTRA).toBeUndefined();
    expect(serializeManagedEnvironment(parsed, provider, values)).toBe(text);
  });

  it("keeps the original single-quote syntax and rejects unsafe keys", () => {
    const parsed = parseDotEnvText(
      "# comment\n NAME = 'C:\\new\\run'\r\n__proto__=miss\nA=B=C\n",
    );
    expect(parsed).toEqual({ NAME: "C:\\new\\run", A: "B=C" });
  });

  it("does not claim unresolved references are usable keys", () => {
    const saved = { FCC_PROVIDER: "open_router", OPENROUTER_API_KEY: "$UNSET" };
    expect(
      describeManagedEnvironment(saved, {}, {}).environmentApiKeyConfigured,
    ).toBe(false);
    expect(
      describeManagedEnvironment(saved, {}, { UNSET: "test" })
        .environmentApiKeyConfigured,
    ).toBe(true);
  });
});

describe("webview selection and host-only credentials", () => {
  const selected = {
    providerName: "yandex_gpt",
    title: "Chosen",
    model: "gpt://chosen/test/latest",
    actualApiKey: "test-selected",
    folderId: "chosen",
    apiBase: "https://ai.api.cloud.yandex.net/v1/",
  };
  const sibling = {
    ...selected,
    title: "Sibling",
    actualApiKey: "test-other",
    folderId: "wrong",
    model: "gpt://wrong/test/latest",
  };
  const selection = {
    action: "startServer",
    environmentProvider: selected.providerName,
    environmentModelTitle: selected.title,
    environmentModel: selected.model,
  } as const;
  const forged = {
    ...selection,
    environmentApiKey: "test-forged",
    environmentBaseUrl: "https://forged.invalid/v1",
    environmentFolderId: "forged",
  };

  it("uses only the selected host's resolved Yandex fields", async () => {
    const load = vi.fn(async () => ({
      selectedModelByRole: { chat: sibling },
      models: [sibling, selected],
    }));
    const result = await planSelectedEnvironmentLaunch(forged, load, {
      YANDEX_API_KEY: "test-ambient",
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      provider: { id: "lmstudio" },
      bridge: {
        apiKey: "test-selected",
        modelUri: selected.model,
        folderId: "chosen",
        baseUrl: "https://ai.api.cloud.yandex.net/v1",
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /forged|test-ambient|test-other/,
    );
  });

  it("rejects a missing profile key even if a sibling or ambient key exists", async () => {
    const source = { ...selected, actualApiKey: "" };
    const result = await planSelectedEnvironmentLaunch(
      forged,
      async () => ({ models: [sibling, source] }),
      { YANDEX_API_KEY: "test-ambient" },
    );
    expect(result?.ok).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(
      /forged|test-ambient|test-other/,
    );
  });

  it("rejects mismatched titles, IDs and providers", async () => {
    for (const patch of [
      { environmentModelTitle: "Sibling" },
      { environmentProvider: "openai" },
      { environmentModel: "Chosen" },
      { environmentModel: "gpt://wrong/test/latest" },
    ]) {
      const result = await planSelectedEnvironmentLaunch(
        { ...forged, ...patch },
        async () => ({ models: [sibling, selected] }),
        {},
      );
      expect(result?.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("test-selected");
    }
  });

  it("keeps local services available when no host configuration is usable", async () => {
    const load = vi.fn(async () => {
      throw new Error("test-private");
    });
    for (const action of [
      "status",
      "update",
      "install",
      "sendInput",
      "stop",
      "stopServer",
    ] as const) {
      expect(
        await planSelectedEnvironmentLaunch({ ...forged, action }, load, {}),
      ).toBeUndefined();
    }
    expect(
      await planSelectedEnvironmentLaunch({ action: "startClient" }, load, {}),
    ).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    const result = await planSelectedEnvironmentLaunch(forged, load, {});
    expect(result?.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("test-private");
  });

  it("keeps the host's local endpoint and ignores a forged key", async () => {
    const local = {
      provider: "lmstudio",
      model: "local-chat",
      apiBase: "http://localhost:4555/v1",
    };
    const result = await planSelectedEnvironmentLaunch(
      {
        ...forged,
        action: "startClient",
        environmentProvider: "LM Studio",
        environmentModel: local.model,
        environmentModelTitle: undefined,
      },
      async () => ({ models: [local] }),
      {},
    );
    expect(result).toMatchObject({
      ok: true,
      values: { baseUrl: local.apiBase, model: "lmstudio/local-chat" },
    });
    expect(JSON.stringify(result)).not.toContain("forged");
  });

  it.each([
    ["openrouter", "https://openrouter.ai/api/v1/", true],
    ["nvidia", "https://integrate.api.nvidia.com/v1/", true],
    ["deepseek", "https://api.deepseek.com/", true],
    ["fireworks", "https://api.fireworks.ai/inference/v1/", true],
    ["moonshot", "https://api.moonshot.cn/v1/", true],
    ["zAI", "https://api.z.ai/api/paas/v4/", true],
    ["deepseek", "https://api.deepseek.com.other.invalid/v1", false],
    ["openrouter", "https://api.deepseek.com/v1", false],
    ["openrouter", "https://user:test-private@openrouter.ai", false],
    ["openai", "https://api.openai.com", false],
  ])("checks %s credentials against %s", async (providerName, apiBase, ok) => {
    const profile = {
      providerName,
      model: "deepseek/local",
      apiBase,
      apiKey: "$PROFILE_KEY",
    };
    const result = await planSelectedEnvironmentLaunch(
      {
        ...forged,
        environmentProvider: providerName,
        environmentModelTitle: undefined,
        environmentModel: profile.model,
      },
      async () => ({ models: [profile] }),
      { PROFILE_KEY: "test-actual" },
    );
    expect(result?.ok).toBe(ok);
    if (ok) expect(result).toMatchObject({ values: { apiKey: "test-actual" } });
    else expect(JSON.stringify(result)).not.toMatch(/test-private|test-actual/);
    expect(JSON.stringify(result)).not.toContain("forged");
  });
});
