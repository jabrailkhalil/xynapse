import type { BaseCompletionOptions, JSONModelDescription } from "core";
import type { ModelPackage } from "./configs/models";
import {
  providers,
  type InputDescriptor,
  type ProviderInfo,
} from "./configs/providers";

export interface ProviderChoice extends ProviderInfo {
  id: string;
}

export interface ModelChoice {
  id: string;
  title: string;
  icon?: string;
  preset?: ModelPackage;
}

export type ConnectionValues = Partial<Record<InputDescriptor["key"], string>>;

const featured = ["yandex_gpt", "gigachat", "openai-aiohttp", "ollama"];

export const providerChoices = Object.entries(providers)
  .flatMap(([id, provider]) =>
    provider && id !== "yandexgpt" ? [{ ...provider, id }] : [],
  )
  .sort((a, b) => a.title.localeCompare(b.title));

export const recommended = featured.flatMap((id) =>
  providerChoices.filter((p) => p.id === id),
);
export const otherProviders = providerChoices.filter(
  (p) => !featured.includes(p.id),
);

export function modelChoices(provider: ProviderInfo): ModelChoice[] {
  const choices: ModelChoice[] = provider.packages.flatMap((preset) => {
    const id = preset.params.model;
    return id && id !== "placeholder"
      ? [{ id, title: preset.title, icon: preset.icon, preset }]
      : [];
  });
  return [...choices, { id: "", title: "Enter a model ID" }];
}

export function connectionFields(provider: ProviderInfo): InputDescriptor[] {
  // A provider can override a completion default later in its field list.
  return Array.from(
    new Map(
      provider.collectInputFor?.map((field) => [field.key, field]),
    ).values(),
  );
}

export function initialValues(provider: ProviderInfo): ConnectionValues {
  return Object.fromEntries(
    connectionFields(provider)
      .filter((f) => f.defaultValue !== undefined && f.key !== "apiKey")
      .map((f) => [f.key, String(f.defaultValue)]),
  );
}

export function isCodestral(provider: ProviderInfo, id: string) {
  return (
    provider.provider === "mistral" && id.toLowerCase().startsWith("codestral")
  );
}

export function connectionError(
  field: InputDescriptor,
  raw = "",
): string | undefined {
  const value = raw.trim();
  if (!value) return field.required ? "Required" : undefined;
  if (field.key === "apiBase") {
    try {
      const url = new URL(value);
      if (
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        /^https?:\/\//i.test(value)
      )
        return;
    } catch {
      // Show a fixed message. A pasted URL may contain credentials.
    }
    return "Enter an HTTP or HTTPS base URL without credentials, query or fragment.";
  }
  if (field.inputType !== "number") return;
  const n = Number(value);
  if (!Number.isFinite(n)) return "Enter a number.";
  if (field.min !== undefined && n < field.min) return `Minimum ${field.min}`;
  if (field.max !== undefined && n > field.max) return `Maximum ${field.max}`;
  if (field.step === 1 && !Number.isSafeInteger(n))
    return "Enter a whole number.";
}

export function modelTitle(
  provider: ProviderInfo,
  choice: ModelChoice,
  customId: string,
) {
  if (!choice.id) return customId.trim();
  if (choice.id === "AUTODETECT") return provider.title;
  return choice.title;
}

export function buildModel(
  provider: ProviderInfo,
  choice: ModelChoice,
  customId: string,
  displayName: string,
  values: ConnectionValues,
): JSONModelDescription | undefined {
  const model = choice.id || customId.trim();
  if (!model || model === "placeholder" || /[\r\n]/.test(model)) return;
  if (choice.preset && !provider.packages.includes(choice.preset)) return;
  const payload: JSONModelDescription = {
    ...provider.params,
    model,
    title: displayName.trim() || modelTitle(provider, choice, customId),
    provider: provider.provider,
    underlyingProviderName: provider.provider,
  };
  if (choice.preset?.params.contextLength)
    payload.contextLength = choice.preset.params.contextLength;
  const completion: BaseCompletionOptions = {};
  // Only collect fields declared by this provider. A stale input must never
  // become a credential or endpoint on another connection.
  for (const field of connectionFields(provider)) {
    const value = values[field.key]?.trim();
    if (connectionError(field, value)) return;
    if (!value) continue;
    const key = field.key;
    if (key === "folderId") {
      payload.requestOptions = { extraBodyProperties: { folderId: value } };
    } else if (key === "contextLength") {
      payload.contextLength = Number(value);
    } else if (key.startsWith("completionOptions.")) {
      Object.assign(completion, {
        [key.slice("completionOptions.".length)]: Number(value),
      });
    } else {
      Object.assign(payload, { [key]: value });
    }
  }
  if (Object.keys(completion).length) payload.completionOptions = completion;
  return payload;
}
