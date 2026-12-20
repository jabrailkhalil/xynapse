import { PublicError } from "../../../../core/util/publicError";

export const YANDEX_OPENAI_BASE_URL = "https://ai.api.cloud.yandex.net/v1";

export function resolveEnvironmentValue(
  value: unknown,
  inherited: NodeJS.ProcessEnv,
) {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  const alias = /^\$(?:\{([a-z_]\w*)\}|([a-z_]\w*))$/i.exec(raw);
  const resolved = alias ? inherited[alias[1] ?? alias[2]]?.trim() : raw;
  if (
    !resolved ||
    /[\x00\r\n{}]|\$[a-z_]/i.test(resolved) ||
    resolved.includes("YOUR_") ||
    /placeholder/i.test(resolved)
  ) {
    return undefined;
  }
  return resolved;
}

// An explicit unresolved value must never fall back to another profile's value.
export function resolvedField(
  value: unknown,
  inherited: NodeJS.ProcessEnv,
): string {
  if (value == null || (typeof value === "string" && !value.trim())) return "";
  const resolved = resolveEnvironmentValue(value, inherited);
  if (!resolved) {
    throw new PublicError(
      "The selected model contains an unresolved secret or environment reference. Configure that value before running the model.",
    );
  }
  return resolved;
}

export function assertProviderEndpoint(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PublicError("The selected provider endpoint is invalid.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new PublicError(
      "Use an HTTP(S) model endpoint without embedded credentials.",
    );
  }
  return url;
}

export function normalizeYandexOpenAiBaseUrl(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed) return YANDEX_OPENAI_BASE_URL;
  assertProviderEndpoint(trimmed);
  if (/foundationmodels/i.test(trimmed)) return YANDEX_OPENAI_BASE_URL;
  return trimmed.replace(/\/chat\/completions\/?$/i, "").replace(/\/+$/, "");
}

export function toYandexOpenAiModelUri(
  model: string,
  folder: string,
): string | undefined {
  if (!model || /\s|[{}$?#\\]/.test(model + folder)) return undefined;
  const qualified = /^gpt:\/\/([^/]*)\/(.+)$/.exec(model);
  if (model.startsWith("gpt://") && !qualified) return undefined;
  const resolvedFolder = qualified?.[1] || folder;
  if (
    !/^[A-Za-z0-9_-]+$/.test(resolvedFolder) ||
    (folder && folder !== resolvedFolder)
  )
    return undefined;
  const path = qualified?.[2] ?? model;
  if (path.split("/").some((part) => !part || part === "." || part === ".."))
    return undefined;
  // Models API can return an exact URI with no revision, e.g. yandexgpt-5.1.
  // Only short IDs from legacy profiles imply /latest.
  if (qualified?.[1]) return model;
  if (qualified && !path.includes("/")) return undefined;
  return (
    "gpt://" +
    resolvedFolder +
    "/" +
    path +
    (path.includes("/") ? "" : "/latest")
  );
}
