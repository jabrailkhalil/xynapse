import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IdeMessengerContext,
  type IIdeMessenger,
} from "../context/IdeMessenger";
import { AddModelForm } from "./AddModelForm";

const mock = vi.hoisted(() => ({
  chat: [] as { provider: string; title: string; model: string }[],
  edit: [] as { provider: string; title: string; model: string }[],
  dispatch: vi.fn(),
  request: vi.fn(),
  post: vi.fn(),
  profile: { id: "local" },
}));

vi.mock("../context/Auth", () => ({
  useAuth: () => ({ selectedProfile: mock.profile }),
}));
vi.mock("../redux/hooks", () => ({
  useAppDispatch: () => mock.dispatch,
  useAppSelector: (select: (state: object) => unknown) =>
    select({
      config: {
        config: {
          modelsByRole: { chat: mock.chat, edit: mock.edit },
          selectedModelByRole: { chat: null, edit: null },
        },
      },
    }),
}));
vi.mock("../redux/thunks/updateSelectedModelByRole", () => ({
  updateSelectedModelByRole: (payload: object) => payload,
}));

function setup(initialProviderId?: string, targetRole?: "chat" | "edit") {
  const done = vi.fn();
  const content = () => (
    <IdeMessengerContext.Provider value={mock as unknown as IIdeMessenger}>
      <AddModelForm
        onDone={done}
        initialProviderId={initialProviderId}
        targetRole={targetRole}
      />
    </IdeMessengerContext.Provider>
  );
  const view = render(content());
  return { done, refresh: () => view.rerender(content()) };
}

async function choose(label: string, option: string) {
  const input = screen.getByRole("combobox", { name: label });
  fireEvent.change(input, { target: { value: option } });
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const save = () =>
  fireEvent.submit(screen.getByRole("form", { name: "Add one model" }));

describe("Add model dialog", () => {
  beforeEach(() => {
    mock.chat = [];
    mock.edit = [];
    mock.request.mockReset();
    mock.request.mockResolvedValue({ status: "success" });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("isolates credentials across providers and submits only the active configuration", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Single model" }));
    fill("API key", "not-for-another-provider");
    fill("Folder ID", "private-folder");
    await choose("Provider", "OpenAI-compatible API");
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.queryByLabelText("Folder ID")).toBeNull();
    expect(screen.getByLabelText("API Base")).toHaveValue(
      "http://localhost:8000/v1/",
    );
    save();
    await screen.findByRole("status");
    expect(mock.request).toHaveBeenCalledOnce();
    expect(mock.request.mock.calls[0][1].model).toMatchObject({
      provider: "openai",
      model: "AUTODETECT",
    });
    expect(mock.request.mock.calls[0][1].model).not.toHaveProperty("apiKey");
    expect(mock.request.mock.calls[0][1].model).not.toHaveProperty(
      "requestOptions",
    );
    expect(mock.dispatch).not.toHaveBeenCalled();
  });

  it("waits for the saved model to appear before switching and never saves twice", async () => {
    let finish!: (value: object) => void;
    mock.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { done, refresh } = setup("anthropic");
    expect(screen.getByRole("button", { name: "Save model" })).toBeDisabled();
    fill("Model ID", "  model-1  ");
    fill("API key", "  fake  ");
    fill("Display name", "Project");
    save();
    save();
    expect(mock.request).toHaveBeenCalledOnce();
    expect(mock.request).toHaveBeenCalledWith("config/addModel", {
      model: expect.objectContaining({
        provider: "anthropic",
        model: "model-1",
        title: "Project",
        apiKey: "fake",
      }),
    });
    expect(screen.getByRole("button", { name: "Yandex Cloud" })).toBeDisabled();
    expect(done).not.toHaveBeenCalled();
    finish({ status: "success" });
    await screen.findByRole("status");
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(mock.dispatch).not.toHaveBeenCalled();
    mock.chat = [{ title: "Project", provider: "other", model: "model-1" }];
    refresh();
    expect(mock.dispatch).not.toHaveBeenCalled();
    mock.chat = [{ title: "Project", provider: "anthropic", model: "model-1" }];
    refresh();
    refresh();
    expect(mock.dispatch).toHaveBeenCalledOnce();
    expect(mock.dispatch).toHaveBeenCalledWith({
      role: "chat",
      modelTitle: "Project",
      selectedProfile: mock.profile,
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(done).toHaveBeenCalledOnce();
  });

  it("rejects whitespace before dispatch and allows retry without exposing raw errors", async () => {
    mock.request
      .mockResolvedValueOnce({ status: "error", error: "fake-secret" })
      .mockRejectedValueOnce(new Error("fake-secret"));
    const { done } = setup("gigachat");
    fill("API key", "   ");
    save();
    expect(mock.request).not.toHaveBeenCalled();
    fill("API key", "fake-secret");
    save();
    expect(await screen.findByRole("alert")).not.toHaveTextContent(
      "fake-secret",
    );
    save();
    await waitFor(() => expect(mock.request).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).not.toHaveTextContent(
      "fake-secret",
    );
    expect(done).not.toHaveBeenCalled();
    save();
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
  });

  it("keeps local server installation separate from saving and validates the endpoint", () => {
    setup("lemonade");
    fireEvent.click(screen.getByRole("button", { name: /Install/ }));
    expect(mock.post).toHaveBeenCalledWith("openUrl", expect.any(String));
    fill("API Base", " ");
    save();
    expect(mock.request).not.toHaveBeenCalled();
  });

  it("searches by model ID and clears the key when switching to Codestral", async () => {
    setup("mistral");
    fill("API key", "not-a-codestral-key");
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "codestral-latest" },
    });
    await userEvent.click(
      await screen.findByRole("option", { name: /codestral-latest/ }),
    );
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.getByText(/uses a separate key/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save model" })).toBeDisabled();
  });

  it("only updates the requested Edit role when its model arrives", async () => {
    const { refresh } = setup("anthropic", "edit");
    fill("Model ID", "model-edit");
    fill("API key", "fake");
    expect(screen.getByLabelText("Use for Edit after saving")).toBeChecked();
    save();
    await screen.findByRole("status");
    mock.chat = [
      { title: "model-edit", provider: "anthropic", model: "model-edit" },
    ];
    refresh();
    expect(mock.dispatch).not.toHaveBeenCalled();
    mock.edit = mock.chat;
    refresh();
    expect(mock.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ role: "edit", modelTitle: "model-edit" }),
    );
  });
});
