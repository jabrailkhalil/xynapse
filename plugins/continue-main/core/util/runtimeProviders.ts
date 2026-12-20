// Model names describe the upstream model, not the credential-bearing host.
// Normalize whole provider names so e.g. "Open Router" and "open-router" agree.
const aliases = new Map<string, string>([
  ["openrouter", "open_router"],
  ["nvidia", "nvidia_nim"],
  ["nvidianim", "nvidia_nim"],
  ["lm_studio", "lmstudio"],
  ["llama.cpp", "llamacpp"],
  ["llama_cpp", "llamacpp"],
  ["z.ai", "zai"],
  ["z_ai", "zai"],
  ["moonshot", "kimi"],
  ["opencode_zen", "opencode"],
  ["fireworks_ai", "fireworks"],
  ["deep_seek", "deepseek"],
  ["yandex_gpt", "yandex"],
  ["yandexgpt", "yandex"],
  ["yandex_cloud", "yandex"],
  ["yandex_openai", "yandex"],
  ["open_ai", "openai"],
  ["openai_compatible", "openai"],
  ["openaicompatible", "openai"],
  ["x_ai", "xai"],
  ["grok", "xai"],
]);

export function normalizeProviderName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return aliases.get(name) ?? name;
}

export type EnvironmentProviderDescriptor = {
  id: string;
  label: string;
  credentialEnv?: string;
  baseUrlEnv?: string;
  defaultModel: string;
  defaultBaseUrl?: string;
};

const ENVIRONMENT_PROVIDER_DESCRIPTORS: EnvironmentProviderDescriptor[] = [
  {
    id: "nvidia_nim",
    label: "NVIDIA NIM",
    credentialEnv: "NVIDIA_NIM_API_KEY",
    defaultModel: "nvidia_nim/z-ai/glm4.7",
  },
  {
    id: "open_router",
    label: "OpenRouter",
    credentialEnv: "OPENROUTER_API_KEY",
    defaultModel: "open_router/anthropic/claude-sonnet-4.5",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    credentialEnv: "DEEPSEEK_API_KEY",
    defaultModel: "deepseek/deepseek-chat",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrlEnv: "LM_STUDIO_BASE_URL",
    defaultBaseUrl: "http://localhost:1234/v1",
    defaultModel: "lmstudio/local-model",
  },
  {
    id: "llamacpp",
    label: "llama.cpp",
    baseUrlEnv: "LLAMACPP_BASE_URL",
    defaultBaseUrl: "http://localhost:8080/v1",
    defaultModel: "llamacpp/local-model",
  },
  {
    id: "ollama",
    label: "Ollama",
    baseUrlEnv: "OLLAMA_BASE_URL",
    defaultBaseUrl: "http://localhost:11434",
    defaultModel: "ollama/llama3.1",
  },
  {
    id: "kimi",
    label: "Kimi",
    credentialEnv: "KIMI_API_KEY",
    defaultModel: "kimi/moonshot-v1-128k",
  },
  {
    id: "wafer",
    label: "Wafer",
    credentialEnv: "WAFER_API_KEY",
    defaultModel: "wafer/DeepSeek-V4-Pro",
  },
  {
    id: "opencode",
    label: "OpenCode Zen",
    credentialEnv: "OPENCODE_API_KEY",
    defaultModel: "opencode/gpt-5.3-codex",
  },
  {
    id: "zai",
    label: "Z.ai",
    credentialEnv: "ZAI_API_KEY",
    defaultModel: "zai/glm-5.1",
  },
  {
    id: "fireworks",
    label: "Fireworks",
    credentialEnv: "FIREWORKS_API_KEY",
    defaultModel: "fireworks/accounts/fireworks/models/kimi-k2p6",
  },
];

export const ENVIRONMENT_SUPPORTED_PROVIDERS =
  ENVIRONMENT_PROVIDER_DESCRIPTORS.map((provider) => provider.id);

export function findEnvironmentProvider(value: unknown) {
  const id = normalizeProviderName(value);
  return ENVIRONMENT_PROVIDER_DESCRIPTORS.find(
    (provider) => provider.id === id,
  );
}

export function getSavedEnvironmentProvider(values: Record<string, string>) {
  return (
    findEnvironmentProvider(values.FCC_PROVIDER) ??
    findEnvironmentProvider(values.MODEL?.split("/", 1)[0]) ??
    ENVIRONMENT_PROVIDER_DESCRIPTORS[0]
  );
}

const CORE_PROVIDERS = new Set([
  "yandex",
  "anthropic",
  "openai",
  "deepseek",
  "xai",
  "dashscope",
  "qwen",
  "kimi",
]);

/** The native client is a different target from the external environment. */
export function supportsCoreProvider(value: unknown) {
  return CORE_PROVIDERS.has(normalizeProviderName(value));
}

export function environmentLabel(value: unknown): string | undefined {
  const id = normalizeProviderName(value);
  return id === "yandex"
    ? "Xynapse Bridge"
    : findEnvironmentProvider(id)?.label;
}
