import type { EnvironmentOpenRequest } from "./protocol";

import {
  type EnvironmentProviderDescriptor,
  findEnvironmentProvider,
  normalizeProviderName,
} from "../../../../core/util/runtimeProviders";

export {
  type EnvironmentProviderDescriptor,
  ENVIRONMENT_SUPPORTED_PROVIDERS,
  findEnvironmentProvider,
  getSavedEnvironmentProvider,
  normalizeProviderName,
} from "../../../../core/util/runtimeProviders";

function explicitProvider(request: EnvironmentOpenRequest) {
  return (
    normalizeProviderName(request?.environmentProvider) ||
    normalizeProviderName(request?.provider)
  );
}

export function environmentProviderForRequest(request: EnvironmentOpenRequest) {
  const provider = explicitProvider(request);
  return findEnvironmentProvider(
    provider || request?.environmentModel?.split("/", 1)[0],
  );
}

export function isYandexEnvironmentRequest(request: EnvironmentOpenRequest) {
  const provider = explicitProvider(request);
  if (provider) return provider === "yandex";
  return /^gpt:\/\//i.test(request?.environmentModel?.trim() ?? "");
}

export function formatEnvironmentModelRef(
  provider: EnvironmentProviderDescriptor,
  model?: string,
) {
  const trimmed = model?.trim().replace(/^\/+/, "");
  if (!trimmed) return provider.defaultModel;
  const slash = trimmed.indexOf("/");
  const hasPrefix =
    slash > 0 && normalizeProviderName(trimmed.slice(0, slash)) === provider.id;
  const modelId = hasPrefix ? trimmed.slice(slash + 1) : trimmed;
  return provider.id + "/" + modelId;
}
