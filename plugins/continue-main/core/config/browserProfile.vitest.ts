import { parseConfigYaml } from "@xynapse/config-yaml";
import { describe, expect, it, vi } from "vitest";
import type { IDE } from "..";
import {
  ProfileLifecycleManager,
  type ProfileDescription,
} from "./ProfileLifecycleManager";
import { browserDiagnostics, browserProfile } from "./browserProfile";

vi.mock("./load.js", () => ({ finalToBrowserConfig: vi.fn() }));
vi.mock("../util/Logger.js", () => ({ Logger: { error: vi.fn() } }));

const profile: ProfileDescription = {
  title: "Work",
  id: "org/sample",
  profileType: "platform",
  fullSlug: { ownerSlug: "org", packageSlug: "sample", versionSlug: "latest" },
  iconUrl: "",
  uri: "https://example.test/org/sample",
  errors: [{ fatal: false, message: "Authorization: Bearer secret-message" }],
  rawYaml: `
name: Work
version: 1.0.0
env:
  USER_TOKEN: secret-env
requestOptions:
  headers:
    Authorization: Bearer secret-global
models:
  - uses: org/model
    with:
      API_KEY: secret-model
rules:
  - secret-rule
  - uses: org/rules
    with:
      KEY: secret-rule-secret
prompts:
  - uses: org/prompts
    override:
      prompt: secret-prompt
  - name: Local
    prompt: secret-internal
docs:
  - name: Docs
    startUrl: https://example.test/?token=secret-doc
    sourceFile: docs.yaml
  - uses: org/docs
    with:
      TOKEN: secret-param
`,
};

describe("browser profile projection", () => {
  it("preserves block order and edit references without exposing the profile", () => {
    const visible = browserProfile(profile);
    expect(JSON.stringify(visible)).not.toContain("secret-");
    expect(profile.rawYaml).toContain("secret-model");
    expect(visible.id).toBe(profile.id);
    const parsed = parseConfigYaml(visible.rawYaml!);
    expect(parsed.models).toBeUndefined();
    expect(parsed.rules).toEqual(["", { uses: "org/rules" }]);
    expect(parsed.prompts?.[0]).toEqual({ uses: "org/prompts" });
    expect(parsed.prompts?.[1]).toHaveProperty("name", "Local");
    expect(parsed.docs?.[0]).toHaveProperty("sourceFile", "docs.yaml");
    expect(parsed.docs?.[1]).toEqual({ uses: "org/docs" });
  });

  it("never passes through a malformed source", () => {
    const safe = browserProfile({
      ...profile,
      rawYaml: "apiKey: [secret-partial",
    });
    expect(safe.rawYaml).toBeUndefined();
    expect(JSON.stringify(safe)).not.toContain("secret-");
  });

  it("preserves ordinary guidance mentioning credentials without values", () => {
    const publicErrors = [
      { fatal: false, message: "Authorization failed. Check the API key." },
      { fatal: true, message: "Missing environment secret for Azure." },
      {
        fatal: false,
        message: "Check request headers and the token lifetime.",
      },
    ];
    expect(browserDiagnostics(publicErrors)).toEqual(publicErrors);
  });

  it.each([
    "Failed at line 7\n  apiKey: secret-key",
    'Invalid JSON {"Authorization":"secret-header"}',
    "GET https://user:secret-pass@example.test/",
    "POST https://example.test/?token=secret-query",
    "X-Custom-Auth: secret-header",
    "token=secret-token",
    "Bearer secret-bearer",
  ])("redacts a private diagnostic (%#)", (message) => {
    const messages = browserDiagnostics([{ message, fatal: true }]);
    expect(messages?.[0].fatal).toBe(true);
    expect(messages?.[0].message).not.toContain("secret-");
  });

  it("retains actionable messages and error metadata on the no-config path", async () => {
    const ordinary = {
      fatal: false,
      message: "No API key found for this model.",
      uri: "file:///test.yaml",
    };
    const error = { fatal: true, message: "password=secret-pass" };
    const manager = new ProfileLifecycleManager(
      {
        description: profile,
        setIsActive: vi.fn(),
        doLoadConfig: async () => ({
          config: undefined,
          configLoadInterrupted: true,
          errors: [ordinary, error],
        }),
      },
      {} as IDE,
    );
    const result = await manager.getSerializedConfig([]);
    expect(result.errors?.[0]).toEqual(ordinary);
    expect(JSON.stringify(result.errors)).not.toContain("secret-pass");
    expect(result.configLoadInterrupted).toBe(true);
    expect((await manager.loadConfig([])).errors?.[1]).toEqual(error);
  });
});
