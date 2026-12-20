import {
  type EnvironmentProviderDescriptor,
  getSavedEnvironmentProvider,
} from "./providers";
import { resolveEnvironmentValue } from "./providerValues";

export function parseDotEnvText(raw: string) {
  const values: Record<string, string> = Object.create(null);
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    if (!/^[\w.-]+$/.test(key) || key === "__proto__") continue;
    let value = trimmed.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      // Decode exactly the escapes emitted by quoteDotEnvValue in one pass.
      value = value.slice(1, -1).replace(/\\([\\\"nr])/g, (_, escaped) => {
        if (escaped === "n") return "\n";
        if (escaped === "r") return "\r";
        return escaped;
      });
    } else if (
      value.length >= 2 &&
      value.startsWith("'") &&
      value.endsWith("'")
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function quoteDotEnvValue(value: string) {
  return (
    '"' +
    value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r") +
    '"'
  );
}

export function describeManagedEnvironment(
  values: Record<string, string>,
  discovered: Record<string, string>,
  inherited: NodeJS.ProcessEnv,
) {
  const provider = getSavedEnvironmentProvider(values);
  const model = values.MODEL?.trim() || provider.defaultModel;
  const lookup = (key: string) =>
    [values[key], discovered[key], inherited[key]]
      .map((value) => resolveEnvironmentValue(value, inherited))
      .find(Boolean);
  const configuredCredential =
    !provider.credentialEnv || Boolean(lookup(provider.credentialEnv));
  const baseUrl = provider.baseUrlEnv
    ? lookup(provider.baseUrlEnv) || provider.defaultBaseUrl
    : undefined;

  return {
    environmentProvider: provider.id,
    environmentProviderLabel: provider.label,
    environmentModel: model,
    environmentSourceLabel: values.XYNAPSE_SOURCE_MODEL?.trim() || undefined,
    environmentCredentialEnv: provider.credentialEnv,
    environmentApiKeyConfigured: configuredCredential,
    environmentBaseUrl: baseUrl,
  };
}

export type ManagedEnvironmentValues = {
  model: string;
  apiKey?: string;
  baseUrl?: string;
  sourceLabel?: string;
};

export function serializeManagedEnvironment(
  existing: Record<string, string>,
  provider: EnvironmentProviderDescriptor,
  values: ManagedEnvironmentValues,
) {
  const next: Record<string, string> = {
    ...existing,
    FCC_PROVIDER: provider.id,
    MODEL: values.model,
    MODEL_OPUS: values.model,
    MODEL_SONNET: values.model,
    MODEL_HAIKU: values.model,
    XYNAPSE_SOURCE_MODEL: values.sourceLabel || values.model,
    FCC_OPEN_BROWSER: "false",
    MESSAGING_PLATFORM: "none",
    VOICE_NOTE_ENABLED: "false",
    WHISPER_DEVICE: "cpu",
    ENABLE_WEB_SERVER_TOOLS: "false",
    ENABLE_MODEL_THINKING: "false",
    ENABLE_OPUS_THINKING: "false",
    ENABLE_SONNET_THINKING: "false",
    ENABLE_HAIKU_THINKING: "false",
    HTTP_READ_TIMEOUT: "600",
    HTTP_WRITE_TIMEOUT: "120",
    HTTP_CONNECT_TIMEOUT: "60",
    ANTHROPIC_AUTH_TOKEN: existing.ANTHROPIC_AUTH_TOKEN || "freecc",
  };

  if (provider.credentialEnv && values.apiKey?.trim()) {
    next[provider.credentialEnv] = values.apiKey.trim();
  }
  if (provider.baseUrlEnv) {
    next[provider.baseUrlEnv] =
      values.baseUrl?.trim() || provider.defaultBaseUrl || "";
  }

  const preferredOrder = [
    "FCC_PROVIDER",
    "MODEL",
    "MODEL_OPUS",
    "MODEL_SONNET",
    "MODEL_HAIKU",
    "XYNAPSE_SOURCE_MODEL",
    "NVIDIA_NIM_API_KEY",
    "OPENROUTER_API_KEY",
    "DEEPSEEK_API_KEY",
    "KIMI_API_KEY",
    "WAFER_API_KEY",
    "OPENCODE_API_KEY",
    "ZAI_API_KEY",
    "FIREWORKS_API_KEY",
    "LM_STUDIO_BASE_URL",
    "LLAMACPP_BASE_URL",
    "OLLAMA_BASE_URL",
    "FCC_OPEN_BROWSER",
    "MESSAGING_PLATFORM",
    "VOICE_NOTE_ENABLED",
    "WHISPER_DEVICE",
    "ENABLE_WEB_SERVER_TOOLS",
    "ENABLE_MODEL_THINKING",
    "ENABLE_OPUS_THINKING",
    "ENABLE_SONNET_THINKING",
    "ENABLE_HAIKU_THINKING",
    "HTTP_READ_TIMEOUT",
    "HTTP_WRITE_TIMEOUT",
    "HTTP_CONNECT_TIMEOUT",
    "ANTHROPIC_AUTH_TOKEN",
  ];
  const keys = [
    ...preferredOrder.filter((key) => key in next),
    ...Object.keys(next)
      .filter((key) => !preferredOrder.includes(key))
      .sort(),
  ];
  const lines = [
    "# Managed by Xynapse Environment. This file belongs to the current Xynapse data profile.",
    ...keys.map((key) => `${key}=${quoteDotEnvValue(next[key] ?? "")}`),
    "",
  ];
  return lines.join("\n");
}
