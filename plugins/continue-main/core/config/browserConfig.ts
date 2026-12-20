import type { ModelRole } from "@xynapse/config-yaml";
import type {
  BaseCompletionOptions,
  BrowserSerializedXynapseConfig,
  ExperimentalConfig,
  ILLM,
  ModelDescription,
  XynapseConfig,
} from "..";
import { isFreeTrialLocation } from "./usesFreeTrialApiKey.js";
import { serializePromptTemplates } from "./util.js";

type DisplayModel = Omit<
  ModelDescription,
  | "apiKey"
  | "requestOptions"
  | "apiKeyLocation"
  | "envSecretLocations"
  | "onPremProxyUrl"
>;

function serverOrigin(endpoint?: string): string | undefined {
  if (!endpoint) return;
  try {
    const url = new URL(endpoint);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.origin;
  } catch {
    // Invalid endpoints can contain credentials. Do not echo them.
  }
}

// Completion options sometimes include whole provider-specific payloads.
// The UI needs generation controls but no embedded tools or request bodies.
function completionSettings(
  options?: BaseCompletionOptions,
): BaseCompletionOptions | undefined {
  if (!options) return;
  const keys = [
    "temperature",
    "topP",
    "topK",
    "minP",
    "presencePenalty",
    "frequencyPenalty",
    "mirostat",
    "maxTokens",
    "numThreads",
    "useMmap",
    "keepAlive",
    "numGpu",
    "raw",
    "stream",
    "reasoning",
    "reasoningBudgetTokens",
    "promptCaching",
  ] as const satisfies readonly (keyof BaseCompletionOptions)[];
  const visible = Object.fromEntries(
    keys.flatMap((key) => {
      const value = options[key];
      return typeof value === "number" || typeof value === "boolean"
        ? [[key, value]]
        : [];
    }),
  );
  return options.stop ? { ...visible, stop: options.stop } : visible;
}

function displayModel(llm: ILLM): DisplayModel {
  return {
    provider: llm.providerName,
    underlyingProviderName: llm.underlyingProviderName,
    model: llm.model,
    title: llm.title ?? llm.model,
    apiKeyEmpty: typeof llm.apiKey === "string" && !llm.apiKey.trim(),
    usesFreeTrialApiKey: isFreeTrialLocation(llm.apiKeyLocation),
    apiBase: serverOrigin(llm.apiBase),
    contextLength: llm.contextLength,
    template: llm.template,
    completionOptions: completionSettings(llm.completionOptions),
    baseAgentSystemMessage: llm.baseAgentSystemMessage,
    baseChatSystemMessage: llm.baseChatSystemMessage,
    promptTemplates: serializePromptTemplates(llm.promptTemplates),
    capabilities: llm.capabilities,
    roles: llm.roles,
    configurationStatus: llm.getConfigurationStatus(),
    sourceFile: llm.sourceFile,
    isFromAutoDetect: llm.isFromAutoDetect,
  };
}

function mapRoles<T, U>(
  roles: Record<ModelRole, T>,
  convert: (input: T) => U,
): Record<ModelRole, U> {
  return Object.fromEntries(
    Object.entries(roles).map(([role, entries]) => [role, convert(entries)]),
  ) as Record<ModelRole, U>;
}

function browserFeatures(
  config?: ExperimentalConfig,
): ExperimentalConfig | undefined {
  if (!config) return;
  // Default-context requests send only the provider name and query. The host
  // resolves provider parameters and the separate MCP transport configuration.
  const { modelContextProtocolServers, defaultContext, ...features } = config;
  return {
    ...features,
    defaultContext: defaultContext?.map((entry) =>
      typeof entry === "string"
        ? entry
        : { name: entry.name, query: entry.query, params: {} },
    ),
  };
}

// Legacy commands round-trip their parameter objects through the editor.
// Keep nested command options, but exclude transport data at every level.
const transportKey =
  /^(?:authorization|proxyauthorization|cookie|setcookie|headers|requestoptions|clientcertificate|credentials|privatekey|env|secretaccesskey|.*apikey|.*password|.*passphrase|.*secret|.*token)$/i;

function commandParameters(params: Record<string, unknown>) {
  const converting = new WeakSet<object>();

  function copy(value: unknown): unknown {
    if (typeof value === "function") return undefined;
    if (!value || typeof value !== "object") return value;
    if (converting.has(value)) return undefined;
    converting.add(value);
    const result = Array.isArray(value) ? value.map(copy) : copyFields(value);
    converting.delete(value);
    return result;
  }

  function copyFields(input: object): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(input).flatMap(([key, item]) => {
        const normalized = key.replace(/[-_.\s]/g, "");
        if (transportKey.test(normalized)) return [];
        if (normalized.toLowerCase() === "apibase") {
          return typeof item === "string" ? [[key, serverOrigin(item)]] : [];
        }
        return [[key, copy(item)]];
      }),
    );
  }

  return copyFields(params);
}

/** Keep host credentials, certificates and transport settings off both role maps. */
export function browserConfig(
  config: XynapseConfig,
  usePlatform: boolean,
  tools: BrowserSerializedXynapseConfig["tools"],
): BrowserSerializedXynapseConfig {
  return {
    allowAnonymousTelemetry: config.allowAnonymousTelemetry,
    completionOptions: completionSettings(config.completionOptions),
    slashCommands: config.slashCommands.map(({ run, params, ...rest }) => ({
      ...rest,
      isLegacy: !!run,
      params: params && commandParameters(params),
    })),
    contextProviders: config.contextProviders.map((c) => c.description),
    disableIndexing: config.disableIndexing,
    disableSessionTitles: config.disableSessionTitles,
    ui: config.ui,
    experimental: browserFeatures(config.experimental),
    rules: config.rules,
    docs: config.docs,
    tools,
    mcpServerStatuses: config.mcpServerStatuses.map(
      ({ id, name, type, status, sourceFile, isProtectedResource }) => ({
        id,
        name,
        type,
        status,
        sourceFile,
        isProtectedResource,
      }),
    ),
    tabAutocompleteOptions: config.tabAutocompleteOptions,
    usePlatform,
    modelsByRole: mapRoles(config.modelsByRole, (models) =>
      models.map(displayModel),
    ),
    selectedModelByRole: mapRoles(config.selectedModelByRole, (model) =>
      model ? displayModel(model) : null,
    ),
  };
}
