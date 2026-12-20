import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EnvironmentOpenRequest } from "../runtime/protocol";
import { planClient, planPty } from "./launch";
import { getDefaultEnvironmentHome, resolveEnvironmentLocation } from "./paths";
import {
  childEnvironment,
  terminalEnvironment,
  toolEnvironment,
} from "./variables";

const fixtures = vi.hoisted(() => ({
  directories: new Set<string>(),
  files: new Set<string>(),
}));
vi.mock("core/util/paths", () => ({
  getXynapseGlobalPath: () => "/synthetic/profile",
}));
vi.mock("node:fs", () => ({
  statSync: (file: string) => ({
    isDirectory: () => fixtures.directories.has(file),
  }),
  existsSync: (file: string) =>
    fixtures.files.has(file) || fixtures.directories.has(file),
}));

const cwd = path.resolve("synthetic/O'Brien & Co/$(echo test)");
const root = path.join(cwd, ".external", "environment");
const inherited = {
  PATH: "system",
  OPENAI_API_KEY: "test-ambient",
  yandex_api_key: "test-ambient",
  KIMI_API_KEY: "test-ambient",
  YANDEX_FOLDER_ID: "test-ambient",
  ANTHROPIC_AUTH_TOKEN: "test-ambient",
  OTHER_API_KEY: "test-ambient",
  FCC_ENV_FILE: "test-ambient",
  DEEPSEEK_BASE_URL: "https://ambient.invalid",
  XYNAPSE_ENVIRONMENT_UPSTREAM: "test-ambient",
  HTTPS_PROXY: "http://example.invalid",
  GIT_ASKPASS: "ask",
};
const saved = {
  FCC_PROVIDER: "deepseek",
  MODEL: "deepseek/test",
  DEEPSEEK_API_KEY: "test-selected",
  KIMI_API_KEY: "test-stale",
  YANDEX_API_KEY: "test-stale",
  ANTHROPIC_AUTH_TOKEN: "freecc",
  PATH: "test-forged",
  NODE_OPTIONS: "test-forged",
  UV_TOOL_DIR: "test-forged",
  XYNAPSE_ENVIRONMENT_UPSTREAM: "test-forged",
  FCC_ENV_FILE: "test-forged",
};
function location() {
  fixtures.directories.add(path.dirname(root));
  fixtures.directories.add(root);
  fixtures.files.add(path.join(root, "pyproject.toml"));
  return {
    ...resolveEnvironmentLocation([path.join(cwd, "nested")], cwd),
    cwd,
  };
}
afterEach(() => {
  vi.unstubAllEnvs();
  fixtures.directories.clear();
  fixtures.files.clear();
});

describe("Environment paths and shell plans", () => {
  it("finds the checkout upward and keeps its env outside the project", () => {
    expect(location()).toMatchObject({
      cwd,
      root,
      parent: path.dirname(root),
      exists: true,
      error: undefined,
      paths: {
        environmentHome: path.dirname(root),
        environmentEnvPath: path.join(
          getDefaultEnvironmentHome(),
          "environment.env",
        ),
        projectStateRoot: path.join(cwd, ".xynapse", "environment"),
      },
    });
  });
  it("prefers portable data over any dev checkout without a writable global fallback", () => {
    const portable = path.join(cwd, "portable data");
    vi.stubEnv("VSCODE_PORTABLE", portable);
    fixtures.directories.add(portable);
    const home = path.join(portable, ".xynapse", "environment");
    expect(location()).toMatchObject({
      root: path.join(home, "upstream"),
      exists: false,
      paths: {
        environmentHome: home,
        environmentEnvPath: path.join(home, "environment.env"),
      },
    });
  });
  it("distinguishes missing and unrecognized upstream directories", () => {
    const absent = resolveEnvironmentLocation([]);
    expect(absent.error).toContain("not installed");
    fixtures.directories.add(absent.root);
    expect(resolveEnvironmentLocation([]).error).toContain("not the upstream");
  });
  it.each(["linux", "win32"] as const)(
    "uses one-shot commands with literal paths on %s",
    (os) => {
      const directory = location();
      const clone = planPty("update", { ...directory, exists: false }, "a", os);
      const update = planPty("update", directory, "b", os);
      const install = planPty("install", directory, "c", os);
      const server = planPty("server", directory, "d", os);
      expect(clone.cwd).toBe(path.dirname(root));
      expect(clone.command).toContain(
        "git clone https://github.com/Alishahryar1/free-claude-code.git",
      );
      expect(
        childEnvironment(clone, inherited, saved).XYNAPSE_ENVIRONMENT_UPSTREAM,
      ).toBe(root);
      expect(update.cwd).toBe(root);
      expect(update.command).toContain("git pull --ff-only");
      expect(update.command).toContain(
        os === "win32" ? "exit $LASTEXITCODE" : "set -e",
      );
      expect(install.command).toContain("uv python install 3.14");
      expect(server.command).toContain("fcc-server");
      expect(server.cwd).toBe(root);
      for (const plan of [clone, update, install, server]) {
        expect(plan.args).toEqual(
          os === "win32"
            ? ["-NoLogo", "-NoProfile", "-Command", plan.command]
            : ["-c", plan.command],
        );
        expect(plan.args.join(" ")).not.toMatch(
          /O'Brien|\$\(echo test\)|test-selected/,
        );
      }
    },
  );
  it.each([
    "default",
    "plan",
    "acceptEdits",
    "dontAsk",
    "bypassPermissions",
    "x'; echo bad; '",
  ])("preserves only known permission modes for %s", (permission) => {
    const request = { permissionMode: permission } as EnvironmentOpenRequest;
    const expected = permission.startsWith("x'") ? "default" : permission;
    expect(planClient(location(), request, "test").command).toBe(
      "fcc-claude --permission-mode '" + expected + "'",
    );
  });
});

describe("child environment boundaries", () => {
  it("finds uv after bootstrap without changing the user PATH or registry", () => {
    const task = planPty("install", location(), "setup");
    const source = {
      ...inherited,
      UV_UNMANAGED_INSTALL: "test-forged",
      UV_INSTALL_DIR: "test-forged",
      UV_PYTHON_INSTALL_REGISTRY: "true",
    };
    const setup = childEnvironment(task, source, saved);
    const bin = path.join(getDefaultEnvironmentHome(), "uv", "bin");
    expect(setup).toMatchObject({
      UV_INSTALL_DIR: bin,
      UV_TOOL_BIN_DIR: bin,
      UV_PYTHON_BIN_DIR: bin,
      UV_NO_MODIFY_PATH: "1",
      INSTALLER_NO_MODIFY_PATH: "1",
      UV_PYTHON_INSTALL_REGISTRY: "false",
    });
    expect(setup.UV_UNMANAGED_INSTALL).toBeUndefined();
    expect(toolEnvironment(inherited).PATH?.split(path.delimiter)[0]).toBe(bin);
    expect(source).toMatchObject({
      PATH: "system",
      UV_INSTALL_DIR: "test-forged",
      UV_PYTHON_INSTALL_REGISTRY: "true",
    });
  });
  it("keeps all model credentials and the managed file out of setup and probes", () => {
    const task = planPty("install", location(), "setup");
    for (const env of [
      toolEnvironment(inherited),
      childEnvironment(task, inherited, saved),
    ]) {
      expect(env).toMatchObject({
        HTTPS_PROXY: inherited.HTTPS_PROXY,
        GIT_ASKPASS: "ask",
      });
      expect(env.FCC_ENV_FILE).toBeUndefined();
      expect(env.NODE_OPTIONS).toBeUndefined();
      expect(JSON.stringify(env)).not.toMatch(
        /test-(?:selected|ambient|stale|forged)/,
      );
      expect(env.PATH).toContain("system");
    }
  });
  it("sends the selected credential only to the proxy and unsets inherited terminal values", () => {
    const dir = location();
    const proxy = childEnvironment(
      planPty("server", dir, "s"),
      inherited,
      saved,
    );
    const client = terminalEnvironment(
      childEnvironment(planClient(dir, undefined, "c"), inherited, saved),
      inherited,
    );
    expect(proxy).toMatchObject({
      MODEL: saved.MODEL,
      DEEPSEEK_API_KEY: "test-selected",
      FCC_OPEN_BROWSER: "false",
      FCC_ENV_FILE: dir.paths.environmentEnvPath,
      XYNAPSE_ENVIRONMENT_UPSTREAM: dir.root,
    });
    expect(client).toMatchObject({
      DEEPSEEK_API_KEY: null,
      ANTHROPIC_AUTH_TOKEN: "freecc",
      OPENAI_API_KEY: null,
      yandex_api_key: null,
      YANDEX_API_KEY: null,
      OTHER_API_KEY: null,
    });
    expect(JSON.stringify([proxy, client])).not.toMatch(
      /test-(?:ambient|stale|forged)/,
    );
    expect(JSON.stringify(client)).not.toContain("test-selected");
    expect(inherited.OPENAI_API_KEY).toBe("test-ambient");
    expect(saved.KIMI_API_KEY).toBe("test-stale");
  });
  it.each<Record<string, string>>([
    { DEEPSEEK_API_KEY: "" },
    { DEEPSEEK_API_KEY: "$OPENAI_API_KEY" },
    { DEEPSEEK_API_KEY: "bad\nkey" },
    { MODEL: "deepseek/test\x00" },
    { MODEL: "kimi/invalid" },
    { FCC_PROVIDER: "unknown" },
    {
      FCC_PROVIDER: "lmstudio",
      MODEL: "lmstudio/local",
      LM_STUDIO_BASE_URL: "file:///invalid",
    },
  ])("rejects malformed or unresolved model settings %j", (bad) => {
    const proxy = planPty("server", location(), "s");
    expect(() =>
      childEnvironment(proxy, inherited, { ...saved, ...bad }),
    ).toThrow();
  });
});
