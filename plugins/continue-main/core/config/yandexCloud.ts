import fs from "fs";
import { randomUUID } from "crypto";
import * as JSONC from "comment-json";
import YAML from "yaml";
import { hasConflictingYandexRequestOptions } from "./yandexRequestOptions.js";

export const YANDEX_CLOUD_API_BASE = "https://ai.api.cloud.yandex.net/v1";
const environmentReference = "$YANDEX_API_KEY";

interface ProfileCredentials {
  apiKey: string;
  folderId: string;
}

// Environment imports carry only a mode and folder across the IDE boundary.
export type YandexCloudCredentials =
  | (ProfileCredentials & { useEnvironmentApiKey?: false })
  | { folderId: string; useEnvironmentApiKey: true; apiKey?: never };

export interface YandexCloudModel {
  id: string;
  name: string;
}

export type YandexCloudImportResult =
  | {
      ok: true;
      added: number;
      updated: number;
      preserved?: number;
      usesProxy?: boolean;
      models: YandexCloudModel[];
      warning?: string;
    }
  | { ok: false; message: string };

class YandexCloudError extends Error {}
const unsafeSharedSettings =
  "Check shared requestOptions. Remove conflicting authentication or routing headers and enable TLS verification before importing.";

const modelDetails: Record<string, [string, number]> = {
  "yandexgpt-5-pro": ["YandexGPT Pro 5", 32768],
  "yandexgpt-5.1": ["YandexGPT Pro 5.1", 32768],
  "yandexgpt-5-lite": ["YandexGPT Lite 5", 32768],
  "aliceai-llm": ["Alice AI LLM", 131072],
  "aliceai-llm-flash": ["Alice AI LLM Flash", 65536],
  "deepseek-v4-flash": ["DeepSeek V4 Flash", 1048576],
  "qwen3-235b-a22b-fp8": ["Qwen3 235B", 262144],
  "qwen3.6-35b-a3b": ["Qwen3.6 35B", 262144],
  "gpt-oss-120b": ["GPT-OSS 120B", 131072],
  "gpt-oss-20b": ["GPT-OSS 20B", 131072],
};

export function validateYandexCredentials(
  input: YandexCloudCredentials,
): ProfileCredentials {
  const environment = input?.useEnvironmentApiKey === true;
  const fields = environment
    ? ["folderId", "useEnvironmentApiKey"]
    : ["folderId", "apiKey", "useEnvironmentApiKey"];
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    !Object.prototype.hasOwnProperty.call(input, "folderId") ||
    !Object.prototype.hasOwnProperty.call(
      input,
      environment ? "useEnvironmentApiKey" : "apiKey",
    ) ||
    (input.useEnvironmentApiKey !== undefined &&
      typeof input.useEnvironmentApiKey !== "boolean") ||
    Object.keys(input).some((key) => !fields.includes(key))
  ) {
    throw new YandexCloudError("Choose one Yandex Cloud API key source.");
  }
  const apiKey = environment
    ? environmentReference
    : typeof input.apiKey === "string"
    ? input.apiKey.trim()
    : "";
  const folderId =
    typeof input?.folderId === "string" ? input.folderId.trim() : "";
  if (!environment && (!apiKey || /[\s${}\x00-\x1f\x7f]/.test(apiKey))) {
    throw new YandexCloudError("Enter a valid Yandex Cloud API key.");
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(folderId)) {
    throw new YandexCloudError("Enter the Folder ID from Yandex Cloud.");
  }
  return { apiKey, folderId };
}

function requestKey(profileKey: string) {
  if (profileKey !== environmentReference) return profileKey;
  const key = process.env.YANDEX_API_KEY?.trim();
  if (!key)
    throw new YandexCloudError(
      "YANDEX_API_KEY is not set. Set it in the IDE host environment and restart the editor.",
    );
  if (/[\s${}\x00-\x1f\x7f]/.test(key))
    throw new YandexCloudError(
      "YANDEX_API_KEY is invalid. Check the environment variable and restart the editor.",
    );
  return key;
}

/** Keep the exact API model revision; embeddings and other non-chat models are excluded. */
export function parseYandexModels(
  payload: unknown,
  folderId: string,
): YandexCloudModel[] {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as any).data)
  ) {
    throw new YandexCloudError(
      "Yandex Cloud returned an invalid model list. Try again.",
    );
  }
  const ids = new Set<string>();
  for (const item of (payload as { data: unknown[] }).data) {
    if (
      !item ||
      typeof item !== "object" ||
      !("id" in item) ||
      typeof item.id !== "string"
    )
      continue;
    const match = /^gpt:\/\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.@/-]+)$/.exec(
      item.id,
    );
    if (
      match?.[1] === folderId &&
      match[2].split("/").every((part) => part && part !== "." && part !== "..")
    )
      ids.add(match[2]);
  }
  return [...ids].sort().map((id) => {
    const [base, ...revision] = id.split("/");
    const label = modelDetails[base]?.[0] ?? base;
    return {
      id,
      name:
        revision.join("/") === "latest"
          ? label
          : `${label} (${revision.join("/") || "default"})`,
    };
  });
}

export async function listYandexCloudModels(
  credentials: ProfileCredentials,
  fetcher: typeof fetch = fetch,
): Promise<YandexCloudModel[]> {
  // Resolve only here. Saving the profile must never receive this value.
  const apiKey = requestKey(credentials.apiKey);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const url = `${YANDEX_CLOUD_API_BASE}/models`;
    const response = await fetcher(url, {
      headers: {
        Authorization: `Api-Key ${apiKey}`,
        "x-folder-id": credentials.folderId,
        "x-project": credentials.folderId,
      },
      signal: controller.signal,
      redirect: "error",
    });
    if (response.redirected || (response.url && response.url !== url))
      throw new YandexCloudError(
        "Yandex Cloud could not list models. Try again later.",
      );
    if (response.status === 401)
      throw new YandexCloudError(
        "Yandex Cloud rejected the API key. Check it and try again.",
      );
    if (response.status === 403)
      throw new YandexCloudError(
        "Access denied. Check the Folder ID, the ai.languageModels.user role, and the yc.ai.models.viewer key scope.",
      );
    if (response.status === 429)
      throw new YandexCloudError(
        "Yandex Cloud rate limit reached. Try again shortly.",
      );
    if (!response.ok)
      throw new YandexCloudError(
        "Yandex Cloud could not list models. Try again later.",
      );
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new YandexCloudError(
        "Yandex Cloud returned an invalid model list. Try again.",
      );
    }
    const models = parseYandexModels(payload, credentials.folderId);
    if (
      models.some(
        (model) => model.id.includes(apiKey) || model.name.includes(apiKey),
      )
    )
      throw new YandexCloudError(
        "Yandex Cloud returned an invalid model list. Try again.",
      );
    return models;
  } catch (error) {
    // Never expose transport errors, request headers, or response bodies.
    if (error instanceof YandexCloudError) throw error;
    throw new YandexCloudError(
      controller.signal.aborted
        ? "Yandex Cloud connection timed out. Try again."
        : "Could not connect to Yandex Cloud. Check your connection and try again.",
    );
  } finally {
    clearTimeout(timeout);
  }
}

type ProfileModel = {
  provider?: string;
  name?: string;
  title?: string;
  model?: string;
  folderId?: string;
  apiKey?: string;
  apiBase?: string;
  requestOptions?: {
    proxy?: string;
    extraBodyProperties?: Record<string, unknown>;
  };
  roles?: string[];
  contextLength?: number;
  defaultCompletionOptions?: Record<string, unknown>;
};

function matchesModel(
  existing: ProfileModel,
  model: YandexCloudModel,
  folderId: string,
): boolean {
  if (
    (existing?.provider !== "yandex_gpt" &&
      existing?.provider !== "yandexgpt") ||
    typeof existing.model !== "string"
  )
    return false;
  const uri = /^gpt:\/\/([^/]+)\/(.+)$/.exec(existing.model ?? "");
  const existingFolder =
    uri?.[1] ??
    existing.folderId ??
    existing.requestOptions?.extraBodyProperties?.folderId;
  // A complete URI without a revision differs from a /latest URI. Bare
  // model IDs in existing profiles have historically requested /latest.
  const id =
    uri?.[2] ??
    (existing.model.includes("/")
      ? existing.model
      : `${existing.model}/latest`);
  return existingFolder === folderId && id === model.id;
}

// Keep custom endpoints, secret bindings and transport overrides intact. They
// cannot safely be reused when importing credentials for the public API.
function canRefresh(entry: ProfileModel, folderId: string): boolean {
  const { apiKey, apiBase, requestOptions, ...rest } = entry;
  if (
    apiBase !== undefined &&
    apiBase !== YANDEX_CLOUD_API_BASE &&
    apiBase !== YANDEX_CLOUD_API_BASE + "/"
  )
    return false;
  if (
    [
      "baseUrl",
      "actualApiKey",
      "apiKeyLocation",
      "env",
      "providerName",
      "uses",
      "override",
    ].some((key) => key in entry)
  )
    return false;
  if (hasConflictingYandexRequestOptions(requestOptions)) return false;
  const extra = requestOptions?.extraBodyProperties;
  if (
    (entry.folderId !== undefined && entry.folderId !== folderId) ||
    (extra?.folderId !== undefined && extra.folderId !== folderId) ||
    extra?.model !== undefined
  )
    return false;
  if (apiKey !== undefined && typeof apiKey !== "string") return false;
  if (apiKey && apiKey !== environmentReference) {
    if (apiKey.startsWith("$")) return false;
    // A previous key may also occur in a label, custom header or payload.
    // Never duplicate it into an imported entry or a result sent to the UI.
    if (JSON.stringify({ ...rest, requestOptions }).includes(apiKey))
      return false;
  }
  return true;
}

function importTarget(
  entries: ProfileModel[],
  model: YandexCloudModel,
  folderId: string,
  titleKey: "name" | "title",
) {
  const matches = entries.filter((entry) =>
    matchesModel(entry, model, folderId),
  );
  const candidates = matches.filter((entry) => {
    const name = entry[titleKey];
    if (
      name !== undefined &&
      (typeof name !== "string" ||
        entries.some((other) => other !== entry && other?.[titleKey] === name))
    )
      return false;
    return canRefresh(entry, folderId);
  });
  // Several named connections can deliberately point to the same folder and
  // model. Prefer an existing import, otherwise create a new unambiguous entry.
  const target =
    candidates.length === 1
      ? candidates[0]
      : candidates.find((entry) => {
          const name = entry[titleKey];
          return (
            entry.apiBase === YANDEX_CLOUD_API_BASE &&
            entry.model === `gpt://${folderId}/${model.id}` &&
            (name === model.name ||
              name?.startsWith(model.name + " (Yandex Cloud "))
          );
        });
  return {
    index: target ? entries.indexOf(target) : -1,
    preserved: matches.length - (target ? 1 : 0),
  };
}

/** One atomic local write for the whole import, with no changes to unrelated providers. */
export function saveYandexCloudModels(
  configPath: string,
  credentials: ProfileCredentials,
  models: YandexCloudModel[],
) {
  const isYaml = /\.ya?ml$/i.test(configPath);
  const source = fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
  const doc = isYaml ? YAML.parseDocument(source) : undefined;
  if (doc?.errors.length)
    throw new YandexCloudError("Invalid local configuration");
  const config = doc ? doc.toJSON() : JSONC.parse(source);
  if (
    !config ||
    typeof config !== "object" ||
    Array.isArray(config) ||
    (config.models !== undefined && !Array.isArray(config.models))
  )
    throw new YandexCloudError("Invalid local configuration");
  if (hasConflictingYandexRequestOptions(config.requestOptions))
    throw new YandexCloudError(unsafeSharedSettings);
  const entries: ProfileModel[] = [...(config.models ?? [])];
  const titleKey = isYaml ? "name" : "title";
  let added = 0;
  let updated = 0;
  let preserved = 0;
  let usesProxy = !!config.requestOptions?.proxy;
  const imported: YandexCloudModel[] = [];
  for (const model of models) {
    const target = importTarget(entries, model, credentials.folderId, titleKey);
    const { index } = target;
    preserved += target.preserved;
    const old = index >= 0 ? entries[index] : undefined;
    usesProxy ||= !!old?.requestOptions?.proxy;
    let name = old?.[titleKey] || model.name;
    if (!old) {
      const baseName = name;
      let suffix = 2;
      while (entries.some((entry) => entry?.[titleKey] === name))
        name = `${baseName} (Yandex Cloud ${suffix++})`;
    }
    const contextLength = modelDetails[model.id.split("/")[0]]?.[1] ?? 8192;
    const { apiKey: _retiredKey, ...settings } = old ?? {};
    const entry: ProfileModel = {
      ...settings,
      [titleKey]: name,
      provider: "yandex_gpt",
      model: `gpt://${credentials.folderId}/${model.id}`,
      apiBase: YANDEX_CLOUD_API_BASE,
      requestOptions: {
        ...old?.requestOptions,
        extraBodyProperties: {
          ...old?.requestOptions?.extraBodyProperties,
          folderId: credentials.folderId,
        },
      },
      ...(isYaml
        ? {
            roles: [
              ...new Set([...(old?.roles ?? []), "chat", "edit", "apply"]),
            ],
            defaultCompletionOptions: {
              contextLength,
              ...old?.defaultCompletionOptions,
            },
          }
        : { contextLength: old?.contextLength ?? contextLength }),
      apiKey: credentials.apiKey,
    };
    if (old?.folderId !== undefined) entry.folderId = credentials.folderId;
    if (index >= 0) {
      entries[index] = entry;
      updated++;
    } else {
      entries.push(entry);
      added++;
    }
    imported.push({ id: model.id, name });
  }
  let output: string;
  if (doc) {
    doc.set("models", entries);
    output = doc.toString();
  } else {
    config.models = entries;
    output = JSONC.stringify(config, null, 2);
  }
  if (output !== source) {
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, output, { mode: 0o600, flag: "wx" });
      fs.renameSync(temporary, configPath);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
  return {
    added,
    updated,
    models: imported,
    ...(preserved ? { preserved } : {}),
    ...(usesProxy ? { usesProxy } : {}),
  };
}

export async function importYandexCloudModels(
  input: YandexCloudCredentials,
  getConfigPath: () => string,
  fetcher: typeof fetch = fetch,
): Promise<YandexCloudImportResult> {
  let credentials: ProfileCredentials;
  try {
    credentials = validateYandexCredentials(input);
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof YandexCloudError
          ? error.message
          : "Choose one Yandex Cloud API key source.",
    };
  }
  let models: YandexCloudModel[];
  try {
    models = await listYandexCloudModels(credentials, fetcher);
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof YandexCloudError
          ? error.message
          : "Could not connect to Yandex Cloud. Check your connection and try again.",
    };
  }
  if (!models.length)
    return {
      ok: false,
      message:
        "No chat models are available in this folder. Check the Folder ID and API key permissions.",
    };
  try {
    return {
      ok: true,
      ...saveYandexCloudModels(getConfigPath(), credentials, models),
    };
  } catch (error) {
    if (
      error instanceof YandexCloudError &&
      error.message === unsafeSharedSettings
    )
      return { ok: false, message: unsafeSharedSettings };
    return {
      ok: false,
      message:
        "Could not save the local configuration. Check its syntax and file permissions, then try again.",
    };
  }
}
