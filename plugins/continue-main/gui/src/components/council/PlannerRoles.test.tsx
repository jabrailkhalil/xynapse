import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ModelDescription } from "core";
import { LLMConfigurationStatuses } from "core/llm/constants";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import { updateConfig } from "../../redux/slices/configSlice";
import { createMockStore, getEmptyRootState } from "../../util/test/mockStore";
import CouncilDialog from "./CouncilDialog";
import { plannerModels } from "./plannerModels";

const marker = "synthetic-connection-only-data";
const first = {
  title: "Main",
  model: "test",
  provider: "openai",
  underlyingProviderName: "openai",
  apiKey: marker,
  requestOptions: { headers: { Authorization: marker } },
};
const next = {
  ...first,
  title: "A model with a very long title ".repeat(5).trim(),
  model: "next",
};

function profile(models: ModelDescription[]) {
  const { config } = getEmptyRootState().config;
  config.selectedModelByRole.chat = models[0] ?? null;
  config.modelsByRole.chat = models;
  config.modelsByRole.edit = models;
  return config;
}

function setup(models: ModelDescription[]) {
  const state = getEmptyRootState();
  state.config.config = profile(models);
  const store = createMockStore(state);
  const submit = vi.fn();
  const view = render(
    <Provider store={store}>
      <section style={{ width: "190px" }}>
        <CouncilDialog mode="bvc" onClose={vi.fn()} onSubmit={submit} />
      </section>
    </Provider>,
  );
  fireEvent.change(screen.getByLabelText("Task to Plan"), {
    target: { value: "Preserve a zero" },
  });
  return {
    ...view,
    submit,
    changeProfile: (choices: ModelDescription[]) =>
      act(() => {
        store.dispatch(updateConfig(profile(choices)));
      }),
    run: screen.getByRole("button", { name: "Run" }),
    firstRole: screen.getByLabelText("Model for Architect"),
  };
}

describe("planner roles across profile changes", () => {
  it("deduplicates repeated role models and keeps connection details outside the picker", () => {
    expect(plannerModels(profile([first, next]))).toEqual([
      { title: first.title },
      { title: next.title },
    ]);
    const { firstRole, container, run, submit } = setup([first, next]);
    expect(within(firstRole).getAllByRole("option")).toHaveLength(2);
    fireEvent.change(firstRole, { target: { value: next.title } });
    expect(firstRole).toHaveAttribute("title", next.title);
    expect(screen.getByLabelText("Model for Reviewer")).toHaveValue("Main");
    expect(container.innerHTML).not.toContain(marker);
    fireEvent.click(run);
    expect(submit.mock.calls[0][0].roles[0]).toEqual({
      name: "Architect",
      modelTitle: next.title,
    });
    expect(JSON.stringify(submit.mock.calls)).not.toContain(marker);
  });

  it("does not silently remap removed models and supports a single replacement", () => {
    const { run, submit, changeProfile, firstRole } = setup([first]);
    changeProfile([next]);
    expect(run).toBeDisabled();
    expect(firstRole).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("available model");
    fireEvent.keyDown(screen.getByLabelText("Task to Plan"), {
      key: "Enter",
      ctrlKey: true,
    });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Set all models"), {
      target: { value: next.title },
    });
    expect(run).toBeEnabled();
    fireEvent.click(run);
    expect(
      submit.mock.calls[0][0].roles.map(
        (r: { modelTitle: string }) => r.modelTitle,
      ),
    ).toEqual(Array(4).fill(next.title));
  });

  it("blocks ambiguous titles until all roles have an unambiguous model", () => {
    const { firstRole, run } = setup([
      first,
      { ...first, provider: "anthropic" },
      next,
    ]);
    expect(screen.getByRole("alert")).toHaveTextContent("Duplicate name");
    expect(
      within(firstRole).getByRole("option", { name: /Duplicate name/ }),
    ).toBeDisabled();
    expect(run).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Set all models"), {
      target: { value: next.title },
    });
    expect(run).toBeEnabled();
  });

  it("explains an unusable configuration and recovers after a reload", () => {
    const { run, changeProfile } = setup([
      {
        ...first,
        configurationStatus: LLMConfigurationStatuses.MISSING_API_KEY,
      },
    ]);
    expect(screen.getByRole("alert")).toHaveTextContent("Missing API key");
    expect(run).toBeDisabled();
    changeProfile([first]);
    expect(run).toBeEnabled();
  });

  it("keeps a pending task while model data loads", () => {
    const { run, changeProfile } = setup([]);
    expect(run).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Add a chat model");
    changeProfile([first]);
    expect(screen.getByLabelText("Task to Plan")).toHaveValue(
      "Preserve a zero",
    );
    expect(run).toBeEnabled();
  });
});
