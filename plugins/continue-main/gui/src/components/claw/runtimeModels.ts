import {
  environmentLabel,
  supportsCoreProvider,
} from "core/util/runtimeProviders";

// Only public identifiers cross the webview boundary. The runtime resolves
// credentials and transport settings from the matching profile on the host.
export type LabModelLike = {
  model?: string;
  title?: string;
  provider?: string;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function identity(value: unknown): LabModelLike | undefined {
  const profile = record(value);
  if (
    !profile ||
    typeof profile.model !== "string" ||
    !profile.model.trim() ||
    typeof profile.provider !== "string" ||
    !profile.provider.trim()
  )
    return;
  return {
    provider: profile.provider,
    model: profile.model,
    title: typeof profile.title === "string" ? profile.title : undefined,
  };
}

export function getLabModelKey(model: LabModelLike | null | undefined) {
  if (!model) return "";
  return [model.provider, model.title, model.model]
    .map((item) =>
      (item ?? "").replaceAll("%", "%25").replaceAll("::", "%3A%3A"),
    )
    .join("::");
}

export function getLabModelLabel(model: LabModelLike | null | undefined) {
  return model?.title || model?.model || "Select model";
}

export function getEnvironmentProviderId(
  model: LabModelLike | null | undefined,
) {
  return environmentLabel(model?.provider);
}

export function isEnvironmentCompatibleModel(
  model: LabModelLike | null | undefined,
) {
  return Boolean(getEnvironmentProviderId(model));
}

export function collectLabModels(
  config: unknown,
  selectedModel: LabModelLike | null,
) {
  const source = record(config);
  const roles = record(source?.modelsByRole);
  const selected = record(source?.selectedModelByRole);
  const models = new Map<string, LabModelLike>();
  const add = (value: unknown) => {
    const model = identity(value);
    if (!model) return;
    models.set(getLabModelKey(model), model);
  };
  add(selectedModel);
  if (roles || selected) {
    for (const role of ["chat", "edit", "apply"]) {
      add(selected?.[role]);
      const list = roles?.[role];
      if (Array.isArray(list)) list.forEach(add);
    }
  } else if (Array.isArray(source?.models)) {
    // Older configurations predate modelsByRole.
    source.models.forEach((value) => {
      const explicit = record(value)?.roles;
      if (
        !Array.isArray(explicit) ||
        explicit.some(
          (role) => role === "chat" || role === "edit" || role === "apply",
        )
      )
        add(value);
    });
  }
  return [...models.values()];
}

export function XynapseIsCoreRuntimeModel(
  model: LabModelLike | null | undefined,
) {
  return Boolean(model?.model?.trim()) && supportsCoreProvider(model?.provider);
}

export function XynapseCollectCoreRuntimeModels(
  config: unknown,
  selectedModel: LabModelLike | null,
) {
  return collectLabModels(config, selectedModel).filter(
    XynapseIsCoreRuntimeModel,
  );
}

/** Never silently replace the user's chat model with another host. */
export function XynapseFindCoreRuntimeModel(
  config: unknown,
  selectedModel: LabModelLike | null | undefined,
) {
  const selected = identity(
    selectedModel ?? record(record(config)?.selectedModelByRole)?.chat,
  );
  return XynapseIsCoreRuntimeModel(selected) ? selected : undefined;
}
