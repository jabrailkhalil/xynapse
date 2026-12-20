import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IdeMessengerContext, IIdeMessenger } from "../context/IdeMessenger";
import { YandexCloudForm } from "./YandexCloudForm";

function setup(request: ReturnType<typeof vi.fn>) {
  const done = vi.fn();
  render(
    <IdeMessengerContext.Provider
      value={{ request, post: vi.fn() } as unknown as IIdeMessenger}
    >
      <YandexCloudForm onDone={done} />
    </IdeMessengerContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("API key"), {
    target: { value: " test-ui-key " },
  });
  fireEvent.change(screen.getByLabelText("Folder ID"), {
    target: { value: " test-folder " },
  });
  return done;
}

describe("Yandex Cloud connection", () => {
  it("masks the key, imports once and shows models with family icons", async () => {
    let complete!: (value: unknown) => void;
    const request = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const done = setup(request);
    expect(screen.getByText(/saves your API key as plain text/)).toBeVisible();
    expect(screen.getByLabelText("API key")).toHaveAttribute(
      "type",
      "password",
    );
    const form = screen.getByRole("form", { name: "Connect Yandex Cloud" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("config/importYandexCloud", {
      apiKey: "test-ui-key",
      folderId: "test-folder",
    });
    expect(
      screen.getByRole("button", { name: "Connecting and importing…" }),
    ).toBeDisabled();
    complete({
      status: "success",
      content: {
        ok: true,
        added: 2,
        updated: 0,
        models: [
          { id: "deepseek-v4-flash/latest", name: "DeepSeek V4 Flash" },
          { id: "qwen3.6-35b-a3b/latest", name: "Qwen3.6 35B" },
        ],
      },
    });
    await screen.findByRole("status");
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(
      screen.getByText("DeepSeek V4 Flash").querySelector("img"),
    ).toHaveAttribute("src", "/logos/deepseek.png");
    expect(
      screen.getByText("Qwen3.6 35B").querySelector("img"),
    ).toHaveAttribute("src", "/logos/qwen.png");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(done).toHaveBeenCalledOnce();
  });

  it("clears a pasted key when switching sources and sends only the environment flag and folder", async () => {
    let complete!: (value: unknown) => void;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    setup(request);
    const toggle = screen.getByRole("checkbox", {
      name: "Use YANDEX_API_KEY from environment",
    });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("API key")).toBeNull();
    expect(
      screen.getByText(/Only the reference \$YANDEX_API_KEY/),
    ).toBeVisible();
    expect(screen.queryByText(/plain text/)).toBeNull();
    const form = screen.getByRole("form");
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("config/importYandexCloud", {
      useEnvironmentApiKey: true,
      folderId: "test-folder",
    });
    expect(toggle).toBeDisabled();
    expect(screen.getByLabelText("Folder ID")).toBeDisabled();
    complete({
      status: "success",
      content: {
        ok: true,
        added: 1,
        updated: 0,
        preserved: 1,
        usesProxy: true,
        models: [],
      },
    });
    const result = await screen.findByRole("status");
    expect(result).toHaveTextContent("custom connections were kept");
    expect(result).toHaveTextContent("configured proxy");
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Connect and import all models" }),
    ).toBeDisabled();
  });

  it("shows host setup guidance, never sends a stale key, and supports a retry", async () => {
    const missing =
      "YANDEX_API_KEY is not set. Set it in the IDE host environment and restart the editor.";
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        status: "success",
        content: { ok: false, message: missing },
      })
      .mockResolvedValueOnce({
        status: "success",
        content: { ok: false, message: "private runtime key" },
      })
      .mockResolvedValueOnce({
        status: "success",
        content: { ok: true, added: 1, updated: 0, models: [] },
      });
    setup(request);
    fireEvent.click(screen.getByRole("checkbox"));
    const form = screen.getByRole("form");
    const folder = screen.getByLabelText("Folder ID");
    fireEvent.change(folder, { target: { value: "  " } });
    fireEvent.submit(form);
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(folder, { target: { value: "my-folder" } });
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent(missing);
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).not.toHaveTextContent(
      "private runtime key",
    );
    fireEvent.submit(form);
    expect(await screen.findByRole("status")).toHaveTextContent("1 added");
    for (const [, data] of request.mock.calls) {
      expect(data).toEqual({
        folderId: "my-folder",
        useEnvironmentApiKey: true,
      });
    }
  });

  it("shows a safe failure and allows another attempt", async () => {
    const request = vi
      .fn()
      .mockRejectedValue(new Error("test-ui-key in a raw exception"));
    setup(request);
    fireEvent.submit(screen.getByRole("form"));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).not.toHaveTextContent("test-ui-key");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect and import all models" }),
      ).toBeEnabled(),
    );
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });

  it("keeps known denial guidance but never echoes an unexpected response", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        status: "success",
        content: { ok: false, message: "test-ui-key / test-folder" },
      })
      .mockResolvedValueOnce({
        status: "success",
        content: {
          ok: false,
          message: "Yandex Cloud rejected the API key. Check it and try again.",
        },
      })
      .mockResolvedValueOnce({
        status: "success",
        content: {
          ok: true,
          added: 1,
          updated: 0,
          models: [],
          warning: "test-ui-key",
        },
      });
    setup(request);
    const form = screen.getByRole("form");
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).not.toHaveTextContent(
      /test-ui-key|test-folder/,
    );
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "rejected the API key",
    );
    fireEvent.submit(form);
    expect(await screen.findByRole("status")).not.toHaveTextContent(
      "test-ui-key",
    );
    fireEvent.change(screen.getByLabelText("Folder ID"), {
      target: { value: "  " },
    });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.submit(form);
    expect(request).toHaveBeenCalledTimes(3);
  });
});
