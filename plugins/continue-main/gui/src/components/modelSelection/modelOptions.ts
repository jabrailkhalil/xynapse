import type { ModelRole } from "@xynapse/config-yaml";
import type { ModelDescription } from "core";
import { LLMConfigurationStatuses } from "core/llm/constants";
import { providers } from "../../pages/AddNewModel/configs/providers";

interface LegacyFields {
  class_name?: string;
}

export type ModelSummary = Partial<ModelDescription> & LegacyFields;

export interface ModelOption {
  value: string;
  title: string;
  provider?: string;
  providerLabel?: string;
  model?: string;
  detected?: boolean;
  problem?: string;
}

// The selection thunk uses this identifier for older, untitled models.
export function modelValue(model?: ModelSummary | null) {
  return (
    [model?.title, model?.model, model?.class_name].find(
      (s) => typeof s === "string" && s.trim(),
    ) ?? ""
  );
}

export function configurationProblem(model: ModelSummary): string | undefined {
  switch (model.configurationStatus) {
    case LLMConfigurationStatuses.MISSING_API_KEY:
      return "Missing API key";
    case LLMConfigurationStatuses.MISSING_ENV_SECRET:
      return "Missing environment secret";
    case LLMConfigurationStatuses.VALID:
    case undefined:
      break;
    default:
      return "Invalid configuration";
  }
  if (!modelValue(model)) return "Missing model name";
  // A local server can run without authentication. A blank key on a hosted
  // provider used to be hidden in Chat while still selectable in Settings.
  const requiresKey =
    model.provider &&
    providers[model.provider]?.collectInputFor?.some(
      (field) => field.key === "apiKey" && field.required,
    );
  const emptyKey =
    model.apiKeyEmpty ??
    (typeof model.apiKey === "string" && !model.apiKey.trim());
  if (emptyKey && requiresKey !== false) return "Missing API key";
}

export function modelOption(item: ModelSummary): ModelOption {
  const title = item.title?.trim()
    ? item.title
    : item.class_name && item.model
    ? `${item.class_name} - ${item.model}`
    : modelValue(item);
  const providerId =
    item.provider === "openai" &&
    item.apiBase &&
    !/^https:\/\/api\.openai\.com(?:\/|$)/i.test(item.apiBase)
      ? "openai-aiohttp"
      : item.provider;
  return {
    value: modelValue(item),
    title: title || "Unnamed model",
    model: item.model,
    provider: item.provider,
    providerLabel: providerId && (providers[providerId]?.title ?? providerId),
    detected: item.isFromAutoDetect,
    problem: configurationProblem(item),
  };
}

export function modelOptions(items: ModelSummary[]) {
  // The host updates by title and picks the first match. A duplicate must
  // not present another provider as selectable under that same identifier.
  const seen = new Set<string>();
  return items
    .map((item) => {
      const option = modelOption(item);
      if (seen.has(option.value))
        option.problem = "Duplicate name. Rename in profile";
      seen.add(option.value);
      return option;
    })
    .sort(
      (a, b) =>
        Number(!!a.problem) - Number(!!b.problem) ||
        a.title.localeCompare(b.title),
    );
}

interface RoleModels {
  modelsByRole: Partial<Record<ModelRole, ModelSummary[]>>;
  selectedModelByRole: Partial<Record<ModelRole, ModelSummary | null>>;
}

export function selectionFor(config: RoleModels, editing: boolean) {
  // Only inline edits can fall back to Chat. Changing a chat model must
  // never select an embedder, reranker or another unrelated role.
  const activeRole: ModelRole =
    editing && config.modelsByRole.edit?.length ? "edit" : "chat";
  const options = modelOptions(config.modelsByRole[activeRole] ?? []);
  const available = options.filter((option) => !option.problem);
  const selected = config.selectedModelByRole[activeRole];
  const current = available.find(
    (option) =>
      option.value === modelValue(selected) &&
      (!selected?.provider || option.provider === selected.provider),
  );
  return { activeRole, options, available, current };
}
