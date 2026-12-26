import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  IdeMessengerContext,
  type IIdeMessenger,
} from "../../../context/IdeMessenger";
import { OnboardingProvidersTab } from "./OnboardingProvidersTab";

const mock = vi.hoisted(() => ({
  post: vi.fn(),
  request: vi.fn(),
  finish: vi.fn(),
  uri: "config.yaml",
}));
vi.mock("../hooks/useOnboardingCard", () => ({
  useOnboardingCard: () => ({ close: mock.finish }),
}));
vi.mock("../../../util/localStorage", () => ({
  getLocalStorage: () => "Completed",
  setLocalStorage: vi.fn(),
}));
vi.mock("../../../context/Auth", () => ({
  useAuth: () => ({ selectedProfile: { id: "local", uri: mock.uri } }),
}));
vi.mock("../../../redux/hooks", () => ({
  useAppSelector: () => [],
  useAppDispatch: () => vi.fn(),
}));
vi.mock("../../../redux/thunks/updateSelectedModelByRole", () => ({
  updateSelectedModelByRole: vi.fn(),
}));

function setup() {
  render(
    <IdeMessengerContext.Provider value={mock as unknown as IIdeMessenger}>
      <OnboardingProvidersTab isDialog />
    </IdeMessengerContext.Provider>,
  );
}

describe("Provider onboarding", () => {
  beforeEach(() => {
    mock.uri = "config.yaml";
    mock.request.mockReset();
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

  it("only sends the currently selected preset and waits for confirmation", async () => {
    setup();
    fireEvent.click(
      screen.getByRole("button", { name: /Add provider presets/ }),
    );
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "former-key" },
    });
    fireEvent.change(screen.getByLabelText("Provider"), {
      target: { value: "Yandex" },
    });
    await userEvent.click(
      await screen.findByRole("option", { name: "Yandex Cloud" }),
    );
    expect(screen.getByLabelText("API key")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: " new-key " },
    });
    const form = screen.getByRole("form");
    fireEvent.submit(form);
    expect(mock.request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Folder ID"), {
      target: { value: " folder " },
    });
    mock.request
      .mockResolvedValueOnce({ status: "error", error: "new-key" })
      .mockResolvedValueOnce({ status: "success" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).not.toHaveTextContent("new-key");
    expect(mock.request).toHaveBeenCalledOnce();
    expect(mock.request).toHaveBeenCalledWith(
      "onboarding/complete",
      expect.objectContaining({
        provider: "yandex_gpt",
        apiKey: "new-key",
        folderId: "folder",
      }),
    );
    expect(mock.finish).not.toHaveBeenCalled();
    fireEvent.submit(form);
    await waitFor(() => expect(mock.finish).toHaveBeenCalledWith(true));
    expect(mock.post).not.toHaveBeenCalled();
  });

  it("allows backing out and restoring a local profile without submitting a key", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Configure manually/ }));
    expect(screen.getByRole("form", { name: "Add one model" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Connection options" }));
    fireEvent.click(screen.getByRole("button", { name: /Restore profile/ }));
    expect(mock.post).toHaveBeenCalledWith("xynapse/importProfile", undefined);
    expect(mock.request).not.toHaveBeenCalled();
  });

  it("only offers supported connection methods for a local JSON profile", () => {
    mock.uri = "config.json";
    setup();
    expect(
      screen.queryByRole("button", { name: /provider presets/ }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /Configure manually/ }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: /Yandex Cloud/ })).toBeEnabled();
  });
});
