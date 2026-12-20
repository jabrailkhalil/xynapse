import * as fs from "node:fs";
import * as path from "node:path";

import {
  getConfigJsonPath,
  getConfigYamlPath,
  getXynapseGlobalPath,
  setConfigFilePermissions,
} from "core/util/paths";
import * as YAML from "yaml";
import type { EnvironmentOpenRequest } from "../runtime/protocol";
import { getEnvironmentManagedEnvPath } from "./paths";
import { discoverEnvironmentValues } from "../runtime/environmentProfiles";
import {
  type EnvironmentPlan,
  planEnvironmentLaunch,
  planSelectedEnvironmentLaunch,
  savedBridgeRequest,
} from "../runtime/environmentPlan";
import {
  type EnvironmentProviderDescriptor,
  isYandexEnvironmentRequest,
} from "../runtime/providers";
import { ensureXynapseEnvironmentBridge } from "../runtime/environmentBridge";
import {
  parseDotEnvText,
  describeManagedEnvironment,
  type ManagedEnvironmentValues,
  serializeManagedEnvironment,
} from "../runtime/managedEnvironment";

function collectEnvironmentProviderEnvFromLocalFiles(
  request?: EnvironmentOpenRequest,
) {
  const sources: unknown[] = [];
  for (const configPath of [getConfigYamlPath("vscode"), getConfigJsonPath()]) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const raw = fs.readFileSync(configPath, "utf8");
      sources.push(
        configPath.endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw),
      );
    } catch {
      // YAML errors may quote source lines containing credentials.
      console.warn(
        "Could not read local model configuration for the environment bridge.",
      );
    }
  }
  return discoverEnvironmentValues(
    sources,
    process.env,
    request,
    isYandexEnvironmentRequest(request) ? "yandex" : "external",
  );
}

function getLegacyEnvironmentManagedEnvPath() {
  return path.join(getXynapseGlobalPath(), "environment.env");
}

export function readEnvironmentManagedEnv() {
  const envPath = fs.existsSync(getEnvironmentManagedEnvPath())
    ? getEnvironmentManagedEnvPath()
    : getLegacyEnvironmentManagedEnvPath();
  if (!fs.existsSync(envPath)) {
    return {};
  }
  try {
    return parseDotEnvText(fs.readFileSync(envPath, "utf8"));
  } catch (_error) {
    return {};
  }
}

export function getEnvironmentConfigStatus(
  values = readEnvironmentManagedEnv(),
) {
  const status = describeManagedEnvironment(
    values,
    collectEnvironmentProviderEnvFromLocalFiles(),
    process.env,
  );
  // Userinfo and query parameters can be credentials, not status fields.
  if (status.environmentBaseUrl) {
    try {
      const url = new URL(status.environmentBaseUrl);
      if (!["http:", "https:"].includes(url.protocol))
        status.environmentBaseUrl = undefined;
      else if (url.username || url.password || url.search || url.hash) {
        status.environmentBaseUrl = url.origin + url.pathname;
      }
    } catch {
      status.environmentBaseUrl = undefined;
    }
  }
  return status;
}

function writeEnvironmentManagedEnv(
  provider: EnvironmentProviderDescriptor,
  values: ManagedEnvironmentValues,
) {
  const content = serializeManagedEnvironment(
    readEnvironmentManagedEnv(),
    provider,
    values,
  );
  const envPath = getEnvironmentManagedEnvPath();
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  fs.writeFileSync(envPath, content, { encoding: "utf8", mode: 0o600 });
  setConfigFilePermissions(envPath);
  return parseDotEnvText(content);
}

export async function configureEnvironment(
  loadConfig: () => Promise<unknown>,
  request: EnvironmentOpenRequest,
  signal: AbortSignal,
) {
  const plan = await planSelectedEnvironmentLaunch(
    request,
    loadConfig,
    process.env,
  );
  if (!plan)
    return {
      ok: false,
      message: "Choose an available Xynapse model for Environment.",
    } as const;
  return applyEnvironmentPlan(plan, signal);
}

async function applyEnvironmentPlan(
  plan: EnvironmentPlan,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!plan.ok) return plan;
  const { provider, bridge } = plan;
  const values = { ...plan.values };
  if (bridge) {
    values.baseUrl = await ensureXynapseEnvironmentBridge(bridge);
  }
  signal.throwIfAborted();
  const managed = writeEnvironmentManagedEnv(provider, values);
  return { ok: true, managed } as const;
}

export async function restoreSavedBridge(signal: AbortSignal) {
  const saved = readEnvironmentManagedEnv();
  const request = savedBridgeRequest(saved);
  if (!request) return;
  await applyEnvironmentPlan(
    planEnvironmentLaunch(
      { identity: request },
      collectEnvironmentProviderEnvFromLocalFiles(request),
      saved,
      process.env,
    ),
    signal,
  );
}
