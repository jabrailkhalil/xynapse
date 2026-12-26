import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configureEnvironment,
  getEnvironmentConfigStatus,
  restoreSavedBridge,
} from "./configuration";
import { getEnvironmentManagedEnvPath } from "./paths";

const fixture = vi.hoisted(() => ({
  files: new Map<string, string>(),
  ensureBridge: vi.fn(async () => "http://127.0.0.1:50001/v1"),
  permissions: vi.fn(),
  mkdir: vi.fn(),
  write: vi.fn((file: string, content: string) => {
    fixture.files.set(file, content);
  }),
}));
vi.mock("node:fs", () => ({
  statSync: () => ({ isDirectory: () => false }),
  readFileSync: (file: string) => fixture.files.get(file),
  existsSync: (file: string) => fixture.files.has(file),
  writeFileSync: fixture.write,
  mkdirSync: fixture.mkdir,
}));
vi.mock("core/util/paths", () => ({
  getXynapseGlobalPath: () => "/synthetic/profile",
  getConfigJsonPath: () => "/synthetic/config.json",
  getConfigYamlPath: () => "/synthetic/config.yaml",
  setConfigFilePermissions: fixture.permissions,
}));
vi.mock("../runtime/environmentBridge", () => ({
  ensureXynapseEnvironmentBridge: fixture.ensureBridge,
}));

const host = {
  providerName: "yandex_gpt",
  title: "Chosen",
  model: "gpt://chosen/test/latest",
  folderId: "chosen",
  actualApiKey: "test-selected",
};
const request = {
  action: "startServer",
  environmentProvider: host.providerName,
  environmentModel: host.model,
  environmentModelTitle: host.title,
  environmentApiKey: "test-forged",
  environmentBaseUrl: "https://forged.invalid",
  environmentFolderId: "forged",
} as const;
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fixture.files.clear();
});

describe("Environment profile persistence and bridge", () => {
  it("uses the host key only for the bridge, persists its actual port and restores it", async () => {
    vi.stubEnv("YANDEX_API_KEY", "test-ambient");
    const plan = await configureEnvironment(
      async () => ({ models: [host] }),
      request,
      new AbortController().signal,
    );
    expect(plan).toMatchObject({
      ok: true,
      managed: {
        MODEL: "lmstudio/gpt://chosen/test/latest",
        FCC_PROVIDER: "lmstudio",
        LM_STUDIO_BASE_URL: "http://127.0.0.1:50001/v1",
      },
    });
    expect(fixture.ensureBridge).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "test-selected",
        folderId: "chosen",
        modelUri: host.model,
      }),
    );
    expect(fixture.write).toHaveBeenCalledWith(
      getEnvironmentManagedEnvPath(),
      expect.any(String),
      { encoding: "utf8", mode: 0o600 },
    );
    expect(fixture.permissions).toHaveBeenCalledWith(
      getEnvironmentManagedEnvPath(),
    );
    expect(fixture.files.get(getEnvironmentManagedEnvPath())).not.toMatch(
      /test-selected|test-ambient|forged/,
    );
    vi.unstubAllEnvs();
    fixture.files.set(
      "/synthetic/config.json",
      JSON.stringify({ models: [host] }),
    );
    fixture.ensureBridge.mockResolvedValueOnce("http://127.0.0.1:50002/v1");
    await restoreSavedBridge(new AbortController().signal);
    expect(fixture.ensureBridge).toHaveBeenCalledTimes(2);
    expect(getEnvironmentConfigStatus().environmentBaseUrl).toBe(
      "http://127.0.0.1:50002/v1",
    );
  });

  it("reads legacy settings, preserves unrelated saved values and ignores forged profile fields", async () => {
    fixture.files.set(
      path.join("/synthetic/profile", "environment.env"),
      'OTHER="preserved"\n',
    );
    const chosen = {
      ...host,
      providerName: "deepseek",
      model: "deepseek-chat",
    };
    await configureEnvironment(
      async () => ({ models: [chosen] }),
      {
        ...request,
        environmentModel: chosen.model,
        environmentProvider: chosen.providerName,
      },
      new AbortController().signal,
    );
    const content = fixture.files.get(getEnvironmentManagedEnvPath());
    expect(content).toContain('OTHER="preserved"');
    expect(content).toContain('DEEPSEEK_API_KEY="test-selected"');
    expect(content).not.toContain("forged");
    expect(fixture.ensureBridge).not.toHaveBeenCalled();
    expect(JSON.stringify(getEnvironmentConfigStatus())).not.toContain(
      "test-selected",
    );
  });

  it("never persists an aborted bridge plan", async () => {
    const controller = new AbortController();
    fixture.ensureBridge.mockImplementationOnce(async () => {
      controller.abort();
      return "http://127.0.0.1:50001/v1";
    });
    await expect(
      configureEnvironment(
        async () => ({ models: [host] }),
        request,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fixture.write).not.toHaveBeenCalled();
    expect(fixture.mkdir).not.toHaveBeenCalled();
  });

  it("leaves files alone on a missing selector or unresolved profile", async () => {
    const load = vi.fn(async () => ({ models: [] }));
    expect(
      (
        await configureEnvironment(
          load,
          { action: "startServer" },
          new AbortController().signal,
        )
      ).ok,
    ).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(
      (await configureEnvironment(load, request, new AbortController().signal))
        .ok,
    ).toBe(false);
    expect(fixture.write).not.toHaveBeenCalled();
    expect(fixture.ensureBridge).not.toHaveBeenCalled();
  });

  it("omits credentials in status URLs and parser diagnostics", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fixture.files.set("/synthetic/config.json", 'invalid "test-private"');
    const status = getEnvironmentConfigStatus({
      FCC_PROVIDER: "lmstudio",
      MODEL: "lmstudio/test",
      LM_STUDIO_BASE_URL:
        "http://user:test-private@local.invalid:8080/v1?key=test-private#test-private",
    });
    expect(status.environmentBaseUrl).toBe("http://local.invalid:8080/v1");
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("test-private");
  });
});
