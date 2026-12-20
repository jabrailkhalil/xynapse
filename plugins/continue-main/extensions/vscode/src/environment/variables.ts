import { PublicError } from "../../../../core/util/publicError";
import {
  ENVIRONMENT_SUPPORTED_PROVIDERS,
  findEnvironmentProvider,
} from "../runtime/providers";
import {
  assertProviderEndpoint,
  resolvedField,
} from "../runtime/providerValues";
import type { ClientLaunch, PtyLaunch } from "./launch";
import {
  applyEnvironmentPathFixes,
  getDefaultEnvironmentHome,
  getEnvironmentManagedEnvPath,
} from "./paths";

const fields = [
  "FCC_PROVIDER",
  "MODEL",
  "MODEL_OPUS",
  "MODEL_SONNET",
  "MODEL_HAIKU",
  "XYNAPSE_SOURCE_MODEL",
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

const reserved = new Set([
  ...fields,
  "FCC_ENV_FILE",
  "FCC_OPEN_BROWSER",
  "XYNAPSE_ENVIRONMENT_HOME",
  "XYNAPSE_ENVIRONMENT_UPSTREAM",
  "XYNAPSE_ENVIRONMENT_PROJECT_STATE",
  "YANDEX_FOLDER_ID",
  "YANDEX_IAM_TOKEN",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "MOONSHOT_API_KEY",
  "YANDEX_API_KEY",
  "XAI_API_KEY",
  "DASHSCOPE_API_KEY",
  "QWEN_API_KEY",
  "GEMINI_API_KEY",
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "DEEPSEEK_BASE_URL",
  "KIMI_BASE_URL",
  "MOONSHOT_BASE_URL",
  "YANDEX_BASE_URL",
  "XAI_BASE_URL",
  "DASHSCOPE_BASE_URL",
]);
for (const id of ENVIRONMENT_SUPPORTED_PROVIDERS) {
  const descriptor = findEnvironmentProvider(id);
  if (descriptor?.credentialEnv) reserved.add(descriptor.credentialEnv);
  if (descriptor?.baseUrlEnv) reserved.add(descriptor.baseUrlEnv);
}

function controlled(key: string) {
  return reserved.has(key.toUpperCase()) || /_API_KEY$/i.test(key);
}

// No provider discovery, managed file or model credentials in setup/probe processes.
export function toolEnvironment(
  inherited: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(inherited).filter(
      ([key, value]) => !controlled(key) && value !== undefined,
    ),
  );
  applyEnvironmentPathFixes(env);
  return env;
}

export function childEnvironment(
  plan: PtyLaunch | ClientLaunch,
  inherited: NodeJS.ProcessEnv,
  saved: Record<string, string>,
) {
  const env = toolEnvironment(inherited);
  env.XYNAPSE_ENVIRONMENT_HOME = getDefaultEnvironmentHome();
  env.XYNAPSE_ENVIRONMENT_UPSTREAM = plan.upstreamRoot;
  if (plan.projectStateRoot)
    env.XYNAPSE_ENVIRONMENT_PROJECT_STATE = plan.projectStateRoot;
  env.FCC_OPEN_BROWSER = "false";
  if (plan.role === "task") {
    if (plan.operation === "install" || plan.operation === "update") {
      // These switches apply only to setup children. Future launches find the
      // same bin directory through applyEnvironmentPathFixes.
      for (const key of Object.keys(env)) {
        if (
          /^UV_(?:UNMANAGED_INSTALL|INSTALL_DIR|NO_MODIFY_PATH|PYTHON_BIN_DIR|PYTHON_INSTALL_REGISTRY)$/i.test(
            key,
          ) ||
          /^INSTALLER_NO_MODIFY_PATH$/i.test(key)
        )
          delete env[key];
      }
      env.UV_INSTALL_DIR = env.UV_TOOL_BIN_DIR;
      env.UV_NO_MODIFY_PATH = "1";
      env.INSTALLER_NO_MODIFY_PATH = "1";
      env.UV_PYTHON_BIN_DIR = env.UV_TOOL_BIN_DIR;
      env.UV_PYTHON_INSTALL_REGISTRY = "false";
    }
    return env;
  }

  // Persisted settings are data, never an arbitrary process environment overlay.
  const provider = findEnvironmentProvider(saved.FCC_PROVIDER);
  if (!provider || !saved.MODEL?.startsWith(provider.id + "/")) {
    throw new PublicError("The saved Environment model is missing or invalid.");
  }
  for (const key of fields) {
    const value = saved[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || /[\x00\r\n]/.test(value)) {
      throw new PublicError(
        "The saved Environment settings contain invalid characters.",
      );
    }
    env[key] = value;
  }
  env.FCC_ENV_FILE = getEnvironmentManagedEnvPath();
  const base = provider.baseUrlEnv;
  if (base && saved[base]) {
    assertProviderEndpoint(saved[base]);
    env[base] = resolvedField(saved[base], {});
  }
  if (plan.role === "server" && provider.credentialEnv) {
    const key = resolvedField(saved[provider.credentialEnv], {});
    if (!key)
      throw new PublicError(
        "The selected Environment provider is missing its API key.",
      );
    env[provider.credentialEnv] = key;
  }
  return env;
}

// VS Code merges terminal overrides onto its inherited environment. An omitted
// entry can reappear there, so explicitly unset reserved variables with null.
export function terminalEnvironment(
  env: NodeJS.ProcessEnv,
  inherited: NodeJS.ProcessEnv,
) {
  const result: Record<string, string | null | undefined> = {};
  for (const key of [...reserved, ...Object.keys(inherited)]) {
    if (controlled(key)) result[key] = null;
  }
  return Object.assign(result, env);
}
