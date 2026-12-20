import { describe, expect, it } from "vitest";
import {
  ENVIRONMENT_SUPPORTED_PROVIDERS,
  findEnvironmentProvider,
} from "core/util/runtimeProviders";
import {
  collectLabModels,
  getEnvironmentProviderId,
  getLabModelKey,
  XynapseCollectCoreRuntimeModels,
  XynapseFindCoreRuntimeModel,
  XynapseIsCoreRuntimeModel,
} from "./runtimeModels";

const chat = { title: "Local", provider: "Open AI", model: "custom" };
const router = {
  title: "Router",
  provider: "open-router",
  model: "deepseek/chat",
};
const other = { title: "Hosted", provider: "deepseek", model: "deepseek/chat" };
const config = {
  modelsByRole: {
    chat: [chat, router, other],
    edit: [chat],
    apply: [router],
    embed: [{ ...chat, title: "never use" }],
  },
  selectedModelByRole: { chat: router },
};

describe("runtime identity", () => {
  it("uses the same environment names as the host, independent of upstream model ID", () => {
    for (const id of ENVIRONMENT_SUPPORTED_PROVIDERS) {
      expect(getEnvironmentProviderId({ ...router, provider: id })).toBe(
        findEnvironmentProvider(id)?.label,
      );
    }
    expect(getEnvironmentProviderId(router)).toBe("OpenRouter");
    expect(
      getEnvironmentProviderId({ ...router, provider: "Yandex_GPT" }),
    ).toBe("Xynapse Bridge");
    expect(getEnvironmentProviderId({ ...router, provider: "LM Studio" })).toBe(
      "LM Studio",
    );
    expect(
      getEnvironmentProviderId({ ...router, provider: "unsupported-deepseek" }),
    ).toBeUndefined();
    expect(
      getEnvironmentProviderId({
        ...router,
        provider: "openai",
        model: "gpt://folder/model",
      }),
    ).toBeUndefined();
  });

  it("does not substitute another host if the active chat model needs a Continue adapter", () => {
    expect(XynapseFindCoreRuntimeModel(config, router)).toBeUndefined();
    expect(XynapseFindCoreRuntimeModel(config, null)).toBeUndefined();
    expect(
      XynapseFindCoreRuntimeModel({ models: [chat] }, null),
    ).toBeUndefined();
    expect(XynapseFindCoreRuntimeModel(config, chat)).toEqual(chat);
    expect(
      XynapseIsCoreRuntimeModel({ ...router, provider: "openai-compatible" }),
    ).toBe(true);
    expect(
      XynapseIsCoreRuntimeModel({ ...router, provider: "not-openai" }),
    ).toBe(false);
  });

  it("filters by generation roles and never copies a key, header or endpoint", () => {
    const raw = {
      ...other,
      apiKey: "fixture",
      apiBase: "private",
      requestOptions: { headers: { Authorization: "secret" } },
    };
    const copy = {
      modelsByRole: { ...config.modelsByRole, chat: [chat, router, raw] },
    };
    expect(collectLabModels(copy, raw)).toEqual([other, chat, router]);
    expect(XynapseCollectCoreRuntimeModels(copy, raw)).toEqual([other, chat]);
    expect(XynapseFindCoreRuntimeModel(copy, raw)).toEqual(other);
    expect(
      collectLabModels(
        { models: [chat, { ...other, roles: ["embed"] }, null, {}] },
        null,
      ),
    ).toEqual([chat]);
    expect(collectLabModels(null, null)).toEqual([]);
  });

  it("keeps historical identifiers for simple profiles and separates embedded delimiters", () => {
    expect(getLabModelKey({ ...chat, model: "gpt://abc/id" })).toBe(
      "Open AI::Local::gpt://abc/id",
    );
    expect(getLabModelKey({ ...chat, title: "a::b", model: "c" })).not.toBe(
      getLabModelKey({ ...chat, title: "a", model: "b::c" }),
    );
  });
});
