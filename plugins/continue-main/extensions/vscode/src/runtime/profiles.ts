import { PublicError } from "../../../../core/util/publicError";
import { normalizeProviderName } from "./providers";

export type RuntimeModelRequest = {
  modelTitle?: string;
  model?: string;
  provider?: string;
};

type Profile = Record<string, unknown>;

export function asProfile(value: unknown): Profile | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Profile)
    : undefined;
}

export function profileProvider(model: Profile) {
  return (
    normalizeProviderName(model.providerName) ||
    normalizeProviderName(model.provider)
  );
}

export function profileFolder(model: Profile) {
  const request = asProfile(model.requestOptions);
  return model.folderId ?? asProfile(request?.extraBodyProperties)?.folderId;
}

function profiles(input: unknown): Profile[] {
  return Array.isArray(input)
    ? input.filter((item): item is Profile => Boolean(asProfile(item)))
    : [];
}

/**
 * Prefer names in their own fields. A profile whose model ID happens to be
 * another profile's title is a fallback for older clients only.
 */
export function selectResolvedProfile(
  config: unknown,
  request: RuntimeModelRequest,
) {
  const source = asProfile(config);
  const selected = asProfile(source?.selectedModelByRole) ?? {};
  const roles = asProfile(source?.modelsByRole) ?? {};
  const models = new Set([
    ...profiles(Object.values(selected)),
    ...profiles(source?.models),
    ...Object.values(roles).flatMap(profiles),
  ]);
  const provider = normalizeProviderName(request.provider);
  const title = request.modelTitle?.trim();
  const id = request.model?.trim();
  if (!title && !id && !provider) {
    return (
      asProfile(selected.chat) ??
      asProfile(selected.edit) ??
      profiles(roles.chat)[0] ??
      models.values().next().value
    );
  }
  let best: Profile | undefined;
  let bestScore = -1;
  for (const model of models) {
    if (provider && profileProvider(model) !== provider) continue;
    const exactTitle = title && (model.title === title || model.name === title);
    const exactId = id && model.model === id;
    if (title && !exactTitle && model.model !== title) continue;
    if (id && !exactId && model.title !== id) continue;
    const score = (exactTitle ? 2 : 0) + (exactId ? 1 : 0);
    if (score > bestScore) {
      best = model;
      bestScore = score;
    }
  }
  if (!best) {
    throw new PublicError(
      "The requested model is unavailable in the active configuration. Select an available model and try again.",
    );
  }
  return best;
}
