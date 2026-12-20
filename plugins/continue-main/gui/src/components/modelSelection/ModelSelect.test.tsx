import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ModelSelect from "./ModelSelect";

const mock = vi.hoisted(() => {
  const profile = { id: "local", profileType: "local" };
  const chat = { title: "Chat", provider: "local", model: "test" };
  const edit = { title: "Edit", provider: "local", model: "edit" };
  const embed = {
    title: "Embedded engine",
    provider: "local",
    model: "vector",
  };
  return {
    dispatch: vi.fn(),
    navigate: vi.fn(),
    profile,
    chat,
    edit,
    embed,
    state: {
      session: { isInEdit: false },
      config: {
        loading: false,
        config: {
          selectedModelByRole: { chat, edit, embed },
          modelsByRole: {
            chat: [chat] as {
              title: string;
              provider: string;
              model: string;
              apiKey?: string;
            }[],
            edit: [edit],
            embed: [embed],
          },
        },
      },
    },
  };
});

vi.mock("react-router-dom", () => ({ useNavigate: () => mock.navigate }));
vi.mock("../../context/Auth", () => ({
  useAuth: () => ({ selectedProfile: mock.profile }),
}));
vi.mock("../../redux/hooks", () => ({
  useAppDispatch: () => mock.dispatch,
  useAppSelector: (select: (state: object) => unknown) => select(mock.state),
}));
vi.mock("../../redux/thunks/updateSelectedModelByRole", () => ({
  updateSelectedModelByRole: (payload: object) => payload,
}));
vi.mock("../../redux/slices/uiSlice", () => ({
  setShowDialog: () => "open",
  setDialogMessage: () => "add",
}));
vi.mock("../../forms/AddModelForm", () => ({ AddModelForm: () => null }));

function cycle() {
  fireEvent.keyDown(window, { key: "'", metaKey: true, ctrlKey: true });
}

describe("Chat model selection", () => {
  const models = mock.state.config.config.modelsByRole;
  beforeEach(() => {
    mock.state.session.isInEdit = false;
    models.edit = [mock.edit, { ...mock.edit, title: "Edit 2" }];
    models.chat = [
      mock.chat,
      { ...mock.chat, title: "Chat 2", apiKey: "" },
      { ...mock.chat, title: "Chat 3" },
    ];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("never redirects an empty Chat selector to a vector engine or an Edit model", async () => {
    models.chat = [];
    render(<ModelSelect />);
    cycle();
    expect(mock.dispatch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("model-select-button"));
    expect(await screen.findByText("No Chat models configured")).toBeVisible();
    expect(screen.queryByText("Embedded engine")).toBeNull();
    await userEvent.click(
      screen.getByRole("option", { name: "Add Chat model" }),
    );
    expect(mock.dispatch.mock.calls).toEqual([["open"], ["add"]]);
  });

  it.each([
    { editing: false, noEdit: false, role: "chat", title: "Chat 3" },
    { editing: true, noEdit: false, role: "edit", title: "Edit 2" },
    { editing: true, noEdit: true, role: "chat", title: "Chat 3" },
  ])(
    "cycles available choices in the active role only ($role, noEdit=$noEdit)",
    ({ editing, noEdit, role, title }) => {
      mock.state.session.isInEdit = editing;
      if (noEdit) models.edit = [];
      render(<ModelSelect />);
      cycle();
      expect(mock.dispatch).toHaveBeenCalledOnce();
      expect(mock.dispatch).toHaveBeenCalledWith({
        role,
        modelTitle: title,
        selectedProfile: mock.profile,
      });
    },
  );

  it("allows management without selecting an unavailable model", async () => {
    render(<ModelSelect />);
    await userEvent.click(screen.getByTestId("model-select-button"));
    expect(
      await screen.findByRole("option", { name: /Chat 2/ }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(
      screen.getByRole("option", { name: "Manage models" }),
    );
    expect(mock.navigate).toHaveBeenCalledOnce();
    expect(mock.dispatch).not.toHaveBeenCalled();
  });
});
