import type { EnvironmentOpenRequest } from "./protocol";
import type { XynapseEnvironmentBridgeConfig } from "./environmentBridge";
import type { ManagedEnvironmentValues } from "./managedEnvironment";
import { environmentValueForKey } from "./environmentProfiles";
import {
  type EnvironmentProviderDescriptor,
  environmentProviderForRequest,
  findEnvironmentProvider,
  formatEnvironmentModelRef,
  isYandexEnvironmentRequest,
} from "./providers";
import {
  assertProviderEndpoint,
  normalizeYandexOpenAiBaseUrl,
  resolveEnvironmentValue,
  resolvedField,
  toYandexOpenAiModelUri,
} from "./providerValues";
import {
  PublicError,
  publicErrorMessage,
} from "../../../../core/util/publicError";

import {
  profileFolder,
  profileProvider,
  selectResolvedProfile,
} from "./profiles";

type HostEnvironmentInput = {
  identity: EnvironmentOpenRequest;
  apiKey?: string;
  baseUrl?: string;
  folderId?: string;
};

export type EnvironmentPlan =
  | {
      ok: true;
      provider: EnvironmentProviderDescriptor;
      values: ManagedEnvironmentValues;
      bridge?: XynapseEnvironmentBridgeConfig;
    }
  | { ok: false; message: string };

export function savedBridgeRequest(
  saved: Record<string, string>,
): EnvironmentOpenRequest {
  const ref = saved.MODEL?.trim() ?? "";
  const label = saved.XYNAPSE_SOURCE_MODEL?.trim() ?? "";
  const suffix = " via Xynapse Bridge";
  if (
    saved.FCC_PROVIDER !== "lmstudio" ||
    !ref.startsWith("lmstudio/") ||
    !label.endsWith(suffix)
  ) {
    return undefined;
  }
  const model = ref.slice("lmstudio/".length).trim();
  if (!model) return undefined;
  return {
    environmentProvider: "yandex",
    environmentModel: model,
    environmentModelTitle: label.slice(0, -suffix.length),
  };
}

/** Internal input from the resolved host profile or the persisted bridge. */
export function planEnvironmentLaunch(
  profile: HostEnvironmentInput,
  discovered: Record<string, string>,
  saved: Record<string, string>,
  inherited: NodeJS.ProcessEnv,
): EnvironmentPlan {
  const request = profile.identity;
  const sourceLabel =
    request?.environmentModelTitle?.trim() ||
    request?.environmentModel?.trim() ||
    request?.environmentProvider?.trim() ||
    "Xynapse model";
  const value = (key: string | undefined, requested?: string) =>
    environmentValueForKey(key, requested, discovered, saved, inherited);
  try {
    const model = request?.environmentModel?.trim();
    if (isYandexEnvironmentRequest(request)) {
      const apiKey = value("YANDEX_API_KEY", profile.apiKey);
      const folderId = value("YANDEX_FOLDER_ID", profile.folderId);
      if (!apiKey)
        return {
          ok: false,
          message: `The selected Xynapse model "${sourceLabel}" uses Yandex, but YANDEX_API_KEY is not configured in Xynapse settings.`,
        };
      if (!folderId)
        return {
          ok: false,
          message: `The selected Xynapse model "${sourceLabel}" uses Yandex, but YANDEX_FOLDER_ID is not configured in Xynapse settings.`,
        };
      if (!model)
        return {
          ok: false,
          message: `The selected Xynapse model "${sourceLabel}" does not expose a Yandex model id.`,
        };
      const modelUri = toYandexOpenAiModelUri(model, folderId);
      if (!modelUri)
        return {
          ok: false,
          message: `Could not build a Yandex model URI for "${sourceLabel}".`,
        };
      // Only a base URL associated with this key may override the default.
      // In particular, do not send a new webview key to a stale local endpoint.
      const source = profile.apiKey?.trim()
        ? undefined
        : [discovered, saved, inherited].find(
            (item) =>
              resolveEnvironmentValue(item.YANDEX_API_KEY, inherited) ===
              apiKey,
          );
      const endpoint =
        resolvedField(profile.baseUrl, inherited) ||
        resolveEnvironmentValue(source?.YANDEX_BASE_URL, inherited);
      const provider = findEnvironmentProvider("lmstudio")!;
      return {
        ok: true,
        provider,
        values: {
          model: formatEnvironmentModelRef(provider, model),
          sourceLabel: sourceLabel + " via Xynapse Bridge",
        },
        bridge: {
          apiKey,
          baseUrl: normalizeYandexOpenAiBaseUrl(endpoint),
          folderId,
          model,
          modelUri,
          sourceLabel,
        },
      };
    }

    const provider = environmentProviderForRequest(request);
    if (!provider)
      return {
        ok: false,
        message: `Environment uses upstream free-claude-code providers. The selected Xynapse model "${sourceLabel}" is not supported by that upstream runtime. Choose a Xynapse model backed by OpenRouter, DeepSeek, Kimi, Fireworks, Z.ai, NVIDIA NIM, Wafer, OpenCode, LM Studio, llama.cpp, or Ollama.`,
      };
    const apiKey = value(provider.credentialEnv, profile.apiKey);
    if (provider.credentialEnv && !apiKey)
      return {
        ok: false,
        message: `The selected Xynapse model "${sourceLabel}" maps to ${provider.label}, but ${provider.credentialEnv} is not configured in Xynapse settings.`,
      };
    const baseUrl =
      value(provider.baseUrlEnv, profile.baseUrl) || provider.defaultBaseUrl;
    return {
      ok: true,
      provider,
      values: {
        model: formatEnvironmentModelRef(provider, model),
        apiKey,
        baseUrl,
        sourceLabel,
      },
    };
  } catch (error) {
    return { ok: false, message: publicErrorMessage(error) };
  }
}

// The external CLI accepts a key but no endpoint override for these providers.
// Match the origins of the corresponding built-in host profiles before allowing
// a credential to leave a profile that specifies its own API base.
const fixedOrigins = new Map([
  ["nvidia_nim", "https://integrate.api.nvidia.com"],
  ["open_router", "https://openrouter.ai"],
  ["deepseek", "https://api.deepseek.com"],
  ["kimi", "https://api.moonshot.cn"],
  ["fireworks", "https://api.fireworks.ai"],
  ["zai", "https://api.z.ai"],
]);

function selectionField(value: unknown) {
  if (value == null) return undefined;
  if (typeof value !== "string")
    throw new PublicError("Invalid Environment model selector.");
  return value.trim() || undefined;
}

/**
 * The webview conveys a selection only. Build the actual launch input afresh
 * from the host, without spreading the request or consulting saved credentials.
 * A status, stop or install action must still work when config cannot load.
 */
export async function planSelectedEnvironmentLaunch(
  request: EnvironmentOpenRequest,
  loadConfig: () => Promise<unknown>,
  inherited: NodeJS.ProcessEnv,
): Promise<EnvironmentPlan | undefined> {
  if (request?.action !== "startClient" && request?.action !== "startServer")
    return undefined;
  try {
    const id = selectionField(request.environmentModel);
    const title = selectionField(request.environmentModelTitle);
    const host =
      selectionField(request.environmentProvider) ??
      selectionField(request.provider);
    if (!id && !title && !host) return undefined;
    const profile = selectResolvedProfile(await loadConfig(), {
      model: id,
      modelTitle: title,
      provider: host,
    });
    const labels = [profile?.title, profile?.name].filter(Boolean);
    if (!labels.length) labels.push(profile?.model);
    if (
      !profile ||
      (id && profile.model !== id) ||
      (title && !labels.includes(title))
    ) {
      throw new PublicError(
        "The requested model is unavailable in the active configuration.",
      );
    }
    const provider = profileProvider(profile);
    const model = resolvedField(profile.model, inherited);
    if (!provider || !model)
      throw new PublicError(
        "The selected Environment model has no provider or model id.",
      );
    const descriptor = findEnvironmentProvider(provider);
    const yandex = provider === "yandex";
    const source: HostEnvironmentInput = {
      identity: {
        environmentProvider: provider,
        environmentModel: model,
        environmentModelTitle:
          selectionField(profile.title) ??
          selectionField(profile.name) ??
          model,
      },
    };
    if (!descriptor && !yandex)
      return planEnvironmentLaunch(source, {}, {}, {});
    const base = resolvedField(profile.apiBase ?? profile.baseUrl, inherited);
    if (base) {
      const endpoint = assertProviderEndpoint(base);
      if (
        descriptor?.credentialEnv &&
        fixedOrigins.get(descriptor.id) !== endpoint.origin
      ) {
        throw new PublicError(
          "The selected profile uses a custom endpoint that this Environment provider cannot use.",
        );
      }
      source.baseUrl = base;
    }
    if (yandex || descriptor?.credentialEnv) {
      source.apiKey = resolvedField(
        profile.actualApiKey ?? profile.apiKey,
        inherited,
      );
    }
    if (yandex) {
      source.folderId =
        resolvedField(profileFolder(profile), inherited) ||
        /^gpt:\/\/([^/]+)\//.exec(model)?.[1];
    }
    return planEnvironmentLaunch(source, {}, {}, {});
  } catch (error) {
    return { ok: false, message: publicErrorMessage(error) };
  }
}
