import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ModelDescription } from "core";
import { LLMConfigurationStatuses } from "core/llm/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  modelOptions,
  selectionFor,
} from "../../../components/modelSelection/modelOptions";
import ModelRoleSelector from "./ModelRoleSelector";

function model(
  title: string,
  extra: Partial<ModelDescription> = {},
): ModelDescription {
  return {
    title,
    provider: "openai",
    underlyingProviderName: "openai",
    model: "test-id",
    ...extra,
  };
}

function setup(
  models: ModelDescription[],
  selectedModel: ModelDescription | null = null,
) {
  const onSetup = vi.fn();
  const onSelect = vi.fn();
  render(
    <ModelRoleSelector
      displayName="Chat"
      {...{ models, selectedModel, onSetup, onSelect }}
    />,
  );
  return { onSetup, onSelect };
}

describe("Role configuration", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    ),
  );
  afterEach(() => vi.unstubAllGlobals());

  it("opens setup for an empty role without navigating away", async () => {
    const { onSetup } = setup([]);
    await userEvent.click(
      screen.getByRole("button", { name: "Add Chat model" }),
    );
    expect(onSetup).toHaveBeenCalledOnce();
  });

  it("disables invalid options while allowing a local server with no API key", async () => {
    const local = model("Local", { apiKey: "", provider: "ollama" });
    const invalid = model("Hosted", {
      configurationStatus: LLMConfigurationStatuses.MISSING_ENV_SECRET,
    });
    const { onSelect } = setup([invalid, local], invalid);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Missing environment secret",
    );
    await userEvent.click(screen.getByRole("button", { name: /Chat model/ }));
    const locked = await screen.findByRole("option", { name: /Hosted/ });
    expect(locked).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(locked);
    expect(onSelect).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("option", { name: /Local/ }));
    expect(onSelect).toHaveBeenCalledWith(local);
  });

  it("never copies credential or endpoint fields into rendered options", () => {
    const options = modelOptions([
      model("Z", {
        apiKey: "sensitive",
        apiBase: "https://private.test",
        sourceFile: "test-file",
      }),
      model("A", { apiKey: "" }),
    ]);
    expect(options.map((m) => m.value)).toEqual(["Z", "A"]);
    expect(options[0].providerLabel).toBe("OpenAI-compatible API");
    expect(options[1].problem).toBe("Missing API key");
    expect(JSON.stringify(options)).not.toMatch(
      /sensitive|private.test|test-file/,
    );
  });

  it("does not offer a second provider under a title the host resolves to the first", () => {
    const options = modelOptions([
      model("Shared"),
      model("Shared", { provider: "anthropic" }),
    ]);
    expect(options[0].problem).toBeUndefined();
    expect(options[1].problem).toContain("Duplicate name");
  });

  it("uses the empty-key flag without requiring an API key in webview state", () => {
    const options = modelOptions([
      model("Unavailable", { apiKeyEmpty: true }),
      model("Available", { apiKeyEmpty: false }),
    ]);
    expect(options.map((option) => option.problem)).toEqual([
      undefined,
      "Missing API key",
    ]);
  });

  it("resolves legacy model identifiers and the edit role without replacing the active chat role", () => {
    const chat = model("Chat A");
    const edit = { model: "edit-model", class_name: "Local" };
    const config = {
      modelsByRole: { edit: [edit], chat: [chat] },
      selectedModelByRole: { edit, chat },
    };
    expect(selectionFor(config, true)).toMatchObject({
      activeRole: "edit",
      current: { title: "Local - edit-model", value: "edit-model" },
    });
    expect(selectionFor(config, false)).toMatchObject({
      activeRole: "chat",
      current: { title: "Chat A" },
    });
    expect(
      selectionFor({ ...config, modelsByRole: { chat: [chat] } }, true)
        .activeRole,
    ).toBe("chat");
  });
});
