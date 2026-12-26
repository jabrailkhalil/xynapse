import { SecretType } from "@xynapse/config-yaml";
import { describe, expect, it, vi } from "vitest";
import type { ILLM, XynapseConfig } from "..";
import { browserConfig } from "./browserConfig";
import { usesCreditsBasedApiKey } from "./usesFreeTrialApiKey";

vi.mock("../util/paths", () => ({}));
vi.mock("../util/GlobalContext", () => ({ GlobalContext: class {} }));

function hostConfig(
  key = "secret-model-key",
  endpoint = "https://login:secret-pass@example.test:9443/secret-path?key=secret-query",
) {
  const requestOptions = {
    headers: {
      Authorization: "Bearer secret-bearer",
      "X-Custom-Auth": "secret-header",
      Cookie: "secret-cookie",
    },
    extraBodyProperties: { folderId: "secret-folder", token: "secret-extra" },
    proxy: "http://secret-proxy",
    clientCertificate: { cert: "secret-cert", key: "secret-private-key" },
  };
  const completionOptions = {
    reasoning: false,
    maxTokens: 512,
    temperature: 0,
    headers: requestOptions.headers,
  };
  const model = {
    providerName: "openai",
    underlyingProviderName: "openai",
    title: "Work",
    model: "model-id",
    apiKey: key,
    apiBase: endpoint,
    apiKeyLocation: `${SecretType.FreeTrial}:owner/package/secret-name`,
    envSecretLocations: { EXTRA: "secret-location" },
    contextLength: 8192,
    completionOptions,
    requestOptions,
    sourceFile: "local.yaml",
    roles: ["chat", "edit"],
    baseChatSystemMessage: "Chat instructions",
    getConfigurationStatus: () => "valid",
  } as unknown as ILLM;
  return {
    modelsByRole: {
      chat: [model],
      edit: [model],
      apply: [],
      autocomplete: [],
      rerank: [],
      embed: [],
      summarize: [],
    },
    selectedModelByRole: {
      chat: model,
      edit: model,
      apply: null,
      autocomplete: null,
      rerank: null,
      embed: null,
      summarize: null,
    },
    slashCommands: [
      {
        name: "setup",
        description: "Test",
        source: "built-in-legacy",
        params: {
          maxTokens: 512,
          mode: "council",
          requestOptions,
          roles: [
            {
              provider: "local",
              api_key: "secret-command-key",
              Authorization: "secret-command-header",
            },
          ],
        },
      },
    ],
    contextProviders: [],
    tools: [],
    rules: [],
    userToken: "secret-user-token",
    requestOptions,
    completionOptions,
    experimental: {
      useCurrentFileAsContext: true,
      defaultContext: [
        { name: "file", query: "file.txt", params: { apiKey: "secret-param" } },
      ],
      modelContextProtocolServers: [
        {
          transport: {
            type: "stdio",
            command: "secret-command",
            args: ["secret-arg"],
          },
        },
      ],
    },
    mcpServerStatuses: [
      {
        id: "local",
        name: "Test",
        type: "sse",
        status: "connected",
        requestOptions,
        url: "https://secret-host.example.test",
        apiKey: "secret-provider",
        errors: ["secret-message"],
        infos: [],
        prompts: [],
        tools: [],
        resources: [],
        resourceTemplates: [],
        isProtectedResource: true,
      },
    ],
  } satisfies XynapseConfig;
}

describe("browser config projection", () => {
  it("keeps all connection secrets on the host without changing the source", () => {
    const host = hostConfig();
    const before = JSON.stringify(host);
    const safe = browserConfig(host, true, []);
    expect(JSON.stringify(host)).toBe(before);
    expect(JSON.stringify(safe)).not.toContain("secret-");
    expect(safe).not.toHaveProperty("userToken");
    expect(safe.modelsByRole.chat[0]).not.toHaveProperty("apiKey");
    expect(safe.selectedModelByRole.edit).not.toHaveProperty("requestOptions");
    expect(safe.selectedModelByRole.chat).toMatchObject({
      title: "Work",
      model: "model-id",
      provider: "openai",
      sourceFile: "local.yaml",
      apiBase: "https://example.test:9443",
      apiKeyEmpty: false,
      contextLength: 8192,
      configurationStatus: "valid",
      baseChatSystemMessage: "Chat instructions",
      completionOptions: { reasoning: false, temperature: 0, maxTokens: 512 },
    });
    expect(safe.selectedModelByRole.apply).toBeNull();
    expect(safe.mcpServerStatuses[0]).toMatchObject({
      name: "Test",
      status: "connected",
    });
    expect(safe.experimental?.defaultContext?.[0]).toEqual({
      name: "file",
      query: "file.txt",
      params: {},
    });
    expect(safe.experimental?.useCurrentFileAsContext).toBe(true);
    expect(safe.slashCommands[0].params).toEqual({
      maxTokens: 512,
      mode: "council",
      roles: [{ provider: "local" }],
    });
    expect(usesCreditsBasedApiKey(safe)).toBe(true);
  });

  it.each(["", "  "])(
    "distinguishes an empty credential without exposing the original text",
    (key) => {
      const safe = browserConfig(
        hostConfig(key, "secret-invalid-url"),
        false,
        [],
      );
      expect(safe.modelsByRole.chat[0].apiKeyEmpty).toBe(true);
      expect(safe.modelsByRole.chat[0].apiBase).toBeUndefined();
      expect(safe.selectedModelByRole.chat?.apiKeyEmpty).toBe(true);
    },
  );
});
