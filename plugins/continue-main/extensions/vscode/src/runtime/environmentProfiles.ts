import type { EnvironmentOpenRequest } from "./protocol";
import { asProfile, profileFolder, profileProvider } from "./profiles";
import {
  ENVIRONMENT_SUPPORTED_PROVIDERS,
  findEnvironmentProvider,
  normalizeProviderName,
} from "./providers";
import { resolveEnvironmentValue, resolvedField } from "./providerValues";

const externalKeys = ENVIRONMENT_SUPPORTED_PROVIDERS.flatMap((id) => {
  const descriptor = findEnvironmentProvider(id);
  return [descriptor?.credentialEnv, descriptor?.baseUrlEnv].filter(
    (key): key is string => Boolean(key),
  );
});

function* records(value: unknown) {
  // YAML aliases can share subtrees or point to ancestors.
  const seen = new WeakSet<object>();
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    if (!Array.isArray(current)) yield current as Record<string, unknown>;
    const children = Object.values(current);
    for (let i = children.length - 1; i >= 0; i--) {
      if (children[i] && typeof children[i] === "object")
        pending.push(children[i]);
    }
  }
}

function providerForRecord(record: Record<string, unknown>) {
  const explicit = profileProvider(record);
  if (explicit) return explicit;
  if (typeof record.uses === "string")
    return normalizeProviderName(record.uses.split(/[/@]/, 1)[0]);
  const name = normalizeProviderName(record.name);
  if (name === "yandex" || findEnvironmentProvider(name)) return name;
  const id = typeof record.model === "string" ? record.model.trim() : "";
  if (id.startsWith("gpt://")) return "yandex";
  if (/^deepseek[-/]/i.test(id)) return "deepseek";
  return "";
}

function matchScore(
  record: Record<string, unknown>,
  request: EnvironmentOpenRequest,
) {
  const title = request?.environmentModelTitle?.trim();
  const id = request?.environmentModel?.trim();
  return (
    (title && (title === record.title || title === record.name) ? 2 : 0) +
    (id && id === record.model ? 1 : 0)
  );
}

/**
 * Inspect raw local profiles only for the external environment. Native launches
 * always use a resolved model. Never copy Yandex fields into the external
 * process. The local bridge requests them separately for its selected profile.
 */
export function discoverEnvironmentValues(
  configs: unknown,
  inherited: NodeJS.ProcessEnv,
  request?: EnvironmentOpenRequest,
  target: "external" | "yandex" = "external",
) {
  const values: Record<string, string> = {};
  const scores = new Map<string, number>();
  const put = (key: string | undefined, candidate: unknown, score: number) => {
    if (!key || (scores.get(key) ?? -1) >= score) return;
    if (resolveEnvironmentValue(inherited[key], inherited)) return;
    const value = resolveEnvironmentValue(candidate, inherited);
    if (!value) return;
    scores.set(key, score);
    values[key] = value;
  };

  let bestYandex: Record<string, unknown> | undefined;
  let bestScore = -1;
  for (const record of records(configs)) {
    const provider = providerForRecord(record);
    const score = matchScore(record, request);
    const vars = asProfile(record.with);
    if (target === "yandex") {
      if (
        provider === "yandex" &&
        score > bestScore &&
        (record.apiKey ||
          record.actualApiKey ||
          profileFolder(record) ||
          vars?.YANDEX_API_KEY)
      ) {
        bestYandex = record;
        bestScore = score;
      }
      continue;
    }
    if (vars) {
      for (const key of externalKeys) put(key, vars[key], score);
    }
    const descriptor = findEnvironmentProvider(provider);
    if (!descriptor) continue;
    put(descriptor.credentialEnv, record.actualApiKey ?? record.apiKey, score);
    put(descriptor.baseUrlEnv, record.apiBase ?? record.baseUrl, score);
  }

  if (bestYandex) {
    const vars = asProfile(bestYandex.with);
    put(
      "YANDEX_API_KEY",
      bestYandex.actualApiKey ?? bestYandex.apiKey ?? vars?.YANDEX_API_KEY,
      bestScore,
    );
    put(
      "YANDEX_BASE_URL",
      bestYandex.apiBase ?? bestYandex.baseUrl ?? vars?.YANDEX_BASE_URL,
      bestScore,
    );
    put(
      "YANDEX_FOLDER_ID",
      profileFolder(bestYandex) ?? vars?.YANDEX_FOLDER_ID,
      bestScore,
    );
  }
  return values;
}

export function environmentValueForKey(
  key: string | undefined,
  explicit: unknown,
  discovered: Record<string, string>,
  saved: Record<string, string>,
  inherited: NodeJS.ProcessEnv,
) {
  if (!key) return undefined;
  const requested = resolvedField(explicit, inherited);
  if (requested) return requested;
  for (const candidate of [discovered[key], saved[key], inherited[key]]) {
    const resolved = resolveEnvironmentValue(candidate, inherited);
    if (resolved) return resolved;
  }
  return undefined;
}
