import fs from "fs";
import os from "os";

import { ModelConfig, ModelRole } from "@xynapse/config-yaml";
import {
  XynapseConfig,
  ExperimentalModelRoles,
  IDE,
  ILLM,
  JSONModelDescription,
  PromptTemplate,
} from "../";
import { GlobalContext } from "../util/GlobalContext";
import { editConfigFile } from "../util/paths";

function stringify(obj: any, indentation?: number): string {
  return JSON.stringify(
    obj,
    (key, value) => {
      return value === null ? undefined : value;
    },
    indentation,
  );
}

function availableModelName(title: string, names: string[]): string {
  const taken = new Set(names);
  let name = title;
  for (let suffix = 1; taken.has(name); suffix++) {
    name = `${title} (${suffix})`;
  }
  return name;
}

// Match the options read from model.env by config/yaml/models.ts. Never copy
// arbitrary form fields, credentials or a supplied environment into this map.
function modelEnvironment(model: JSONModelDescription): ModelConfig["env"] {
  const env: NonNullable<ModelConfig["env"]> = {};
  for (const key of [
    "apiType",
    "apiVersion",
    "deployment",
    "deploymentId",
    "projectId",
    "region",
    "profile",
    "modelArn",
    "aiGatewaySlug",
    "accountId",
  ] as const) {
    const value = model[key];
    if (typeof value === "string" && value.trim()) env[key] = value.trim();
  }
  if (typeof model.useLegacyCompletionsEndpoint === "boolean") {
    env.useLegacyCompletionsEndpoint = model.useLegacyCompletionsEndpoint;
  }
  return Object.keys(env).length ? env : undefined;
}

function yamlModel(
  model: JSONModelDescription & { folderId?: string },
  role?: keyof ExperimentalModelRoles,
): ModelConfig {
  const { requestOptions, folderId, contextLength } = model;
  const roles: Partial<Record<keyof ExperimentalModelRoles, ModelRole>> = {
    inlineEdit: "edit",
    applyCodeBlock: "apply",
  };
  const yamlRole = role && roles[role];
  const extra = requestOptions?.extraBodyProperties;
  return {
    name: model.title,
    provider: model.provider,
    model: model.model,
    apiKey: model.apiKey,
    apiBase: model.apiBase,
    maxStopWords: model.maxStopWords,
    defaultCompletionOptions:
      contextLength && Number.isSafeInteger(contextLength) && contextLength > 0
        ? { ...model.completionOptions, contextLength }
        : model.completionOptions,
    requestOptions:
      folderId && !extra?.folderId
        ? { ...requestOptions, extraBodyProperties: { ...extra, folderId } }
        : requestOptions,
    env: modelEnvironment(model),
    roles: yamlRole ? [yamlRole] : undefined,
  };
}

export function addModel(
  model: JSONModelDescription,
  role?: keyof ExperimentalModelRoles,
) {
  let foundProfile = false;
  editConfigFile(
    (config) => {
      foundProfile = true;
      config.models ??= [];
      if (config.models.some((m) => stringify(m) === stringify(model))) {
        return config;
      }
      const title = availableModelName(
        model.title,
        config.models.map((m) => m.title),
      );
      config.models.push({ ...model, title });
      if (role) {
        config.experimental ??= {};
        config.experimental.modelRoles ??= {};
        config.experimental.modelRoles[role] = title;
      }
      return config;
    },
    (config) => {
      foundProfile = true;
      config.models ??= [];
      const next = yamlModel(model, role);
      const names = config.models.flatMap((m) =>
        m && "name" in m ? [m.name] : [],
      );
      next.name = availableModelName(model.title, names);
      config.models.push(next);
      return config;
    },
  );
  // editConfigFile skips both callbacks when the profile is missing or invalid.
  if (!foundProfile)
    throw new Error("Cannot add a model without a valid local profile.");
}

export function deleteModel(title: string) {
  editConfigFile(
    (config) => {
      config.models = config.models.filter((m: any) => m.title !== title);
      return config;
    },
    (config) => {
      config.models = config.models?.filter((m: any) => m.name !== title);
      return config;
    },
  );
}

export function getModelByRole<T extends keyof ExperimentalModelRoles>(
  config: XynapseConfig,
  role: T,
): ILLM | undefined {
  const roleTitle = config.experimental?.modelRoles?.[role];

  if (!roleTitle) {
    return undefined;
  }

  const matchingModel = config.modelsByRole.chat.find(
    (model) => model.title === roleTitle,
  );

  return matchingModel;
}

/**
 * This check is to determine if the user is on an unsupported CPU
 * target for our Lance DB binaries.
 *
 * See here for details: https://github.com/jabrailkhalil/Xynapse/issues/940
 */
export function isSupportedLanceDbCpuTargetForLinux(ide?: IDE) {
  const CPU_FEATURES_TO_CHECK = ["avx2", "fma"] as const;

  const globalContext = new GlobalContext();
  const globalContextVal = globalContext.get(
    "isSupportedLanceDbCpuTargetForLinux",
  );

  // If we've already checked the CPU target, return the cached value
  if (globalContextVal !== undefined) {
    return globalContextVal;
  }

  const arch = os.arch();

  // This check only applies to x64
  //https://github.com/lancedb/lance/issues/2195#issuecomment-2057841311
  if (arch !== "x64") {
    globalContext.update("isSupportedLanceDbCpuTargetForLinux", true);
    return true;
  }

  try {
    const cpuFlags = fs.readFileSync("/proc/cpuinfo", "utf-8").toLowerCase();

    const isSupportedLanceDbCpuTargetForLinux = cpuFlags
      ? CPU_FEATURES_TO_CHECK.every((feature) => cpuFlags.includes(feature))
      : true;

    // If it's not a supported CPU target, and it's the first time we are checking,
    // show a toast to inform the user that we are going to disable indexing.
    if (!isSupportedLanceDbCpuTargetForLinux && ide) {
      // We offload our async toast to `showUnsupportedCpuToast` to prevent making
      // our config loading async upstream of `isSupportedLanceDbCpuTargetForLinux`
      void showUnsupportedCpuToast(ide);
    }

    globalContext.update(
      "isSupportedLanceDbCpuTargetForLinux",
      isSupportedLanceDbCpuTargetForLinux,
    );

    return isSupportedLanceDbCpuTargetForLinux;
  } catch (error) {
    // If we can't determine CPU features, default to true
    return true;
  }
}

async function showUnsupportedCpuToast(ide: IDE) {
  const shouldOpenLink = await ide.showToast(
    "warning",
    "Codebase indexing disabled - Your Linux system lacks required CPU features (AVX2, FMA)",
    "Learn more",
  );

  if (shouldOpenLink) {
    void ide.openUrl(
      "https://docs.continue.dev/troubleshooting#i-received-a-codebase-indexing-disabled---your-linux-system-lacks-required-cpu-features-avx2-fma-notification",
    );
  }
}

/**
 * This is required because users are only able to define prompt templates as a
 * string, while internally we also allow prompt templates to be functions
 * @param templates
 * @returns
 */
export function serializePromptTemplates(
  templates: Record<string, PromptTemplate> | undefined,
): Record<string, string> | undefined {
  if (!templates) return undefined;

  return Object.fromEntries(
    Object.entries(templates).map(([key, template]) => {
      const serialized = typeof template === "function" ? "" : template;
      return [key, serialized];
    }),
  );
}
