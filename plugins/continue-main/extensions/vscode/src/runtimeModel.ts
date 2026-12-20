import { PublicError } from "../../../core/util/publicError";
import {
  type RuntimeModelRequest,
  profileFolder,
  profileProvider,
  selectResolvedProfile,
} from "./runtime/profiles";
import type { RuntimeRunPlan } from "./runtime/protocol";
import {
  assertProviderEndpoint,
  resolvedField,
  toYandexOpenAiModelUri,
  YANDEX_OPENAI_BASE_URL,
} from "./runtime/providerValues";

export type { RuntimeModelRequest } from "./runtime/profiles";
export { toYandexOpenAiModelUri } from "./runtime/providerValues";

const environmentKeys = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "DEEPSEEK_API_KEY",
  "DEEPSEEK_BASE_URL",
  "KIMI_API_KEY",
  "KIMI_BASE_URL",
  "MOONSHOT_API_KEY",
  "MOONSHOT_BASE_URL",
  "YANDEX_API_KEY",
  "YANDEX_BASE_URL",
  "YANDEX_FOLDER_ID",
  "XAI_API_KEY",
  "XAI_BASE_URL",
  "DASHSCOPE_API_KEY",
  "DASHSCOPE_BASE_URL",
] as const;

function runtimeFamily(value: string) {
  if (/^(yandex\/|gpt:\/\/)/.test(value)) return "yandex";
  if (/^(grok[/-]|xai\/)/.test(value)) return "grok";
  if (/^qwen[/-]/.test(value)) return "qwen";
  if (/^kimi[/-]/.test(value)) return "kimi";
  if (/^(openai\/|gpt-|o[134](-|$))/.test(value)) return "openai";
  if (/^(anthropic\/|claude-|xynapse-)/.test(value)) return "anthropic";
  return undefined;
}

// The CLI dispatches on the first component. A compatible endpoint can
// legitimately expose another vendor's ID, such as anthropic/claude-… .
function routeFor(prefix: string, id: string) {
  if (prefix === "grok" && id.startsWith("xai/")) return id;
  return id.startsWith(prefix + "/") ? id : `${prefix}/${id}`;
}

/** Build the route and its credentials from the SAME resolved, selected model. */
export function planResolvedRuntimeModel(
  config: unknown,
  request: RuntimeModelRequest = {},
  override?: string,
  inherited: NodeJS.ProcessEnv = process.env,
): RuntimeRunPlan | undefined {
  const selected = selectResolvedProfile(config, request);
  if (!selected) return undefined;
  const provider = profileProvider(selected);
  const modelName = resolvedField(selected.model, inherited);
  const key = resolvedField(
    selected.actualApiKey ?? selected.apiKey,
    inherited,
  );
  const base = resolvedField(selected.apiBase ?? selected.baseUrl, inherited);
  const folder = resolvedField(profileFolder(selected), inherited);
  // Avoid inheriting credentials belonging to an unrelated configured model.
  const env: Record<string, string> = Object.fromEntries(
    environmentKeys.map((name) => [name, ""]),
  );
  // The native executable reuses protocol variable names for compatible
  // providers. The source of a credential remains the selected provider.
  const credentials = (
    prefix: string,
    defaultBase: string,
    sourceKeys = [prefix + "_API_KEY"],
  ) => {
    const endpoint = base || defaultBase;
    const allowAmbient =
      assertProviderEndpoint(endpoint).origin === new URL(defaultBase).origin;
    let selectedKey = key;
    if (!selectedKey && allowAmbient) {
      for (const source of sourceKeys) {
        selectedKey = resolvedField(inherited[source], inherited);
        if (selectedKey) break;
      }
    }
    env[prefix + "_API_KEY"] = selectedKey;
    env[prefix + "_BASE_URL"] = endpoint;
    return allowAmbient;
  };
  let route: string | undefined;
  if (provider === "yandex") {
    const yandexModel = modelName.replace(/^yandex\//, "");
    const resolvedFolder =
      folder ||
      yandexModel.match(/^gpt:\/\/([^/]+)\//)?.[1] ||
      resolvedField(inherited.YANDEX_FOLDER_ID, inherited);
    if (!resolvedFolder || !/^[A-Za-z0-9_-]+$/.test(resolvedFolder))
      throw new PublicError(
        "Yandex Cloud folder ID is missing or invalid. Configure the selected model's folder.",
      );
    const uri = toYandexOpenAiModelUri(yandexModel, resolvedFolder);
    if (!uri)
      throw new PublicError(
        "The Yandex model URI and configured folder do not match, or the model identifier is invalid.",
      );
    route = `yandex/${uri}`;
    credentials("YANDEX", YANDEX_OPENAI_BASE_URL);
    env.YANDEX_FOLDER_ID = resolvedFolder;
  } else if (provider === "anthropic") {
    route = routeFor("anthropic", modelName);
    const allowAmbient = credentials("ANTHROPIC", "https://api.anthropic.com");
    if (allowAmbient && !env.ANTHROPIC_API_KEY)
      env.ANTHROPIC_AUTH_TOKEN = resolvedField(
        inherited.ANTHROPIC_AUTH_TOKEN,
        inherited,
      );
  } else if (provider === "openai" || provider === "deepseek") {
    route = routeFor("openai", modelName);
    credentials(
      "OPENAI",
      provider === "deepseek"
        ? "https://api.deepseek.com/v1"
        : "https://api.openai.com/v1",
      provider === "deepseek" ? ["DEEPSEEK_API_KEY"] : ["OPENAI_API_KEY"],
    );
  } else if (provider === "xai") {
    route = routeFor("grok", modelName);
    credentials("XAI", "https://api.x.ai/v1");
  } else if (["dashscope", "qwen", "kimi"].includes(provider)) {
    route = routeFor(provider === "kimi" ? "kimi" : "qwen", modelName);
    credentials(
      "DASHSCOPE",
      provider === "kimi"
        ? "https://api.moonshot.cn/v1"
        : "https://dashscope.aliyuncs.com/compatible-mode/v1",
      provider === "kimi"
        ? ["KIMI_API_KEY", "MOONSHOT_API_KEY"]
        : ["DASHSCOPE_API_KEY"],
    );
  }
  if (!route) return undefined;
  if (override) {
    const candidate = resolvedField(override, inherited);
    const family = runtimeFamily(route);
    if (!family || runtimeFamily(candidate) !== family)
      throw new PublicError(
        "The runtime model override uses a different provider. Select a matching model or clear the override.",
      );
    if (family === "yandex") {
      const uri = toYandexOpenAiModelUri(
        candidate.replace(/^yandex\//, ""),
        env.YANDEX_FOLDER_ID,
      );
      if (!uri)
        throw new PublicError(
          "The Yandex model URI and configured folder do not match.",
        );
      route = `yandex/${uri}`;
    } else {
      route = routeFor(family, candidate);
    }
  }
  if (!modelName || route.endsWith("/") || /\s|[{}$]/.test(route))
    throw new PublicError(
      "The selected runtime model identifier is invalid. Check its model name and resolved references.",
    );
  return {
    model: route,
    env,
    label: String(selected.title ?? selected.name ?? modelName),
  };
}
