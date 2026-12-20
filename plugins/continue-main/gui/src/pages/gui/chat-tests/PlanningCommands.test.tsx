import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { MessageModes } from "core";
import { describe, expect, it, vi } from "vitest";
import { useAppSelector } from "../../../redux/hooks";
import { newSession, setMode } from "../../../redux/slices/sessionSlice";
import { triggerConfigUpdate } from "../../../util/test/config";
import { renderWithProviders } from "../../../util/test/render";
import {
  getMainEditor,
  sendInputWithMockedResponse,
} from "../../../util/test/utils";
import { Chat } from "../Chat";

const profileMarker = "synthetic-transport-only-value";
const model = {
  title: "Test model",
  provider: "openai",
  underlyingProviderName: "openai",
  model: "test",
  requestOptions: { headers: { Authorization: profileMarker } },
};

function OpenDialog() {
  const { showDialog, dialogMessage } = useAppSelector((state) => state.ui);
  return showDialog ? dialogMessage : null;
}

async function setup(mode: MessageModes, name: string, activeFile = false) {
  const { store, ideMessenger } = await renderWithProviders(
    <>
      <Chat />
      <OpenDialog />
    </>,
  );
  const editor = await getMainEditor();
  await act(async () => {
    triggerConfigUpdate({
      store,
      ideMessenger,
      editConfig(config) {
        config.modelsByRole.chat = [model];
        config.selectedModelByRole.chat = model;
        config.disableSessionTitles = false;
        config.experimental = {
          ...config.experimental,
          defaultContext: activeFile
            ? [{ name: "currentFile", params: {} }]
            : [],
        };
        config.slashCommands = [
          {
            name,
            description: "Plan",
            source: "built-in-legacy",
            isLegacy: true,
          },
        ];
        return config;
      },
    });
    store.dispatch(setMode(mode));
  });
  const stream = vi.spyOn(ideMessenger, "llmStreamChat");
  const requests = vi.spyOn(ideMessenger, "request");
  return { editor, store, ideMessenger, stream, requests };
}

describe("built-in planning from the main chat input", () => {
  it.each([
    ["chat", "bvc", "--first-valid no edits", true],
    ["chat", "council", "easy plan only", true],
    ["plan", "bvc", "--pairwise preserve zero", true],
    ["background", "council", "hard check edges", true],
    ["full", "bvc", "--first-valid check the parser", false],
    ["agent", "council", "easy compare approaches", false],
  ] as const)(
    "routes %s /%s through the selected chat model",
    async (mode, name, input, preview) => {
      const { store, ideMessenger, stream, requests } = await setup(mode, name);
      expect(store.getState().session.mode).toBe(
        mode === "background" ? "plan" : mode,
      );
      await sendInputWithMockedResponse(
        ideMessenger,
        "/" + name + " " + input,
        [{ role: "assistant", content: "Preview text" }],
      );
      await waitFor(() => expect(stream).toHaveBeenCalledOnce());
      const [payload] = stream.mock.calls[0];
      expect(payload.title).toBe(model.title);
      expect(payload.legacySlashCommandData?.command.name).toBe(name);
      expect(payload.legacySlashCommandData?.input).toBe(input);
      expect(
        payload.legacySlashCommandData?.command.params?.bvcPreviewOnly,
      ).toBe(preview || undefined);
      expect(payload.completionOptions.tools).toBeUndefined();
      expect(payload.messages).toEqual([]);
      await waitFor(() =>
        expect(requests).toHaveBeenCalledWith(
          "history/save",
          expect.objectContaining({ title: expect.stringContaining(input) }),
        ),
      );
      expect(requests.mock.calls.map(([type]) => type)).not.toContain(
        "chatDescriber/describe",
      );
      expect(requests.mock.calls.map(([type]) => type)).not.toContain(
        "llm/compileChat",
      );
      expect(
        ideMessenger.postedMessages.some(
          (msg) => msg.messageType === "xynapse/runtimePrompt",
        ),
      ).toBe(false);
      expect(
        requests.mock.calls.some(([type]) => type === "createBackgroundAgent"),
      ).toBe(false);
      expect(JSON.stringify(payload)).not.toContain(profileMarker);
      expect(JSON.stringify(ideMessenger.postedMessages)).not.toContain(
        profileMarker,
      );
    },
  );

  it.each([
    ["agent", "bvc", "--first-valid review parser", "paste"],
    ["full", "bvc", "--pairwise review parser", "suggestion"],
    ["chat", "council", "easy review parser", "suggestion"],
    ["plan", "council", "hard review parser", "paste"],
  ] as const)(
    "keeps Ctrl+Shift+L in %s before /%s %s (%s) out of native execution and the task",
    async (mode, name, task, entry) => {
      const { editor, ideMessenger, stream, store } = await setup(mode, name);
      const contents =
        "/bvc --pairwise this is code\n  const value = '<tag>';\n";
      await act(async () => {
        ideMessenger.mockMessageToWebview("highlightedCode", {
          rangeInFileWithContents: {
            filepath: "file:///test.ts",
            contents,
            range: {
              start: { line: 2, character: 2 },
              end: { line: 4, character: 0 },
            },
          },
        });
      });
      expect(editor.getJSON().content?.[0].type).toBe("code-block");
      await act(async () => {
        if (entry === "suggestion")
          editor.commands.insertPrompt({ title: name, description: "Plan" });
        editor.commands.insertContentAt(editor.state.doc.content.size, {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: (entry === "paste" ? "/" + name + " " : "") + task,
            },
          ],
        });
      });
      fireEvent.click(screen.getByTestId("submit-input-button"));
      await waitFor(() => expect(stream).toHaveBeenCalledOnce());
      const [payload] = stream.mock.calls[0];
      expect(payload.legacySlashCommandData).toMatchObject({
        command: { name },
        input: task,
        selectedCode: [
          {
            filepath: "file:///test.ts",
            contents,
            range: {
              start: { line: 2, character: 2 },
              end: { line: 4, character: 0 },
            },
          },
        ],
      });
      expect(payload.messages).toEqual([]);
      expect(JSON.stringify(payload).split("this is code")).toHaveLength(2);
      expect(
        JSON.stringify(store.getState().session.history[0].message),
      ).toContain("this is code");
      expect(
        ideMessenger.postedMessages.map((m) => m.messageType),
      ).not.toContain("xynapse/runtimePrompt");
    },
  );

  it("preserves the order of same-named files and only drops exact duplicate excerpts", async () => {
    const { editor, ideMessenger, stream } = await setup("agent", "bvc");
    const files = ["file:///src/index.ts", "file:///test/index.ts"];
    const range = {
      start: { line: 0, character: 4 },
      end: { line: 0, character: 9 },
    };
    const contents = "value";
    await act(async () => {
      for (const filepath of [...files, files[0]]) {
        ideMessenger.mockMessageToWebview("highlightedCode", {
          rangeInFileWithContents: { filepath, range, contents },
        });
      }
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: "paragraph",
        content: [{ type: "text", text: "/bvc easy compare the excerpts" }],
      });
    });
    fireEvent.click(screen.getByTestId("submit-input-button"));
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
    const data = stream.mock.calls[0][0].legacySlashCommandData;
    expect(data?.selectedCode).toEqual(
      files.map((filepath) => ({ filepath, range, contents })),
    );
    expect(data?.input).toBe("easy compare the excerpts");
  });

  it("keeps a leading context mention without treating its label as a flag", async () => {
    const { editor, ideMessenger, stream } = await setup("full", "bvc");
    const file = {
      name: "test.ts",
      content: "return value",
      description: "",
      id: { providerTitle: "currentFile", itemId: "test" },
    };
    ideMessenger.responses["context/getContextItems"] = [file];
    await act(async () => {
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "mention",
                attrs: {
                  id: "currentFile",
                  itemType: "contextProvider",
                  label: "--pairwise",
                },
              },
              { type: "text", text: " /bvc --first-valid keep order" },
            ],
          },
        ],
      });
    });
    fireEvent.click(screen.getByTestId("submit-input-button"));
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
    expect(stream.mock.calls[0][0].legacySlashCommandData).toMatchObject({
      input: "--first-valid keep order",
      contextItems: [file],
    });
    expect(ideMessenger.postedMessages.map((m) => m.messageType)).not.toContain(
      "xynapse/runtimePrompt",
    );
  });

  it("keeps an unavailable planner in the editor even in Full", async () => {
    const { editor, ideMessenger, stream } = await setup("full", "council");
    await sendInputWithMockedResponse(
      ideMessenger,
      "/bvc --first-valid draft",
      [],
    );
    expect(editor.getText()).toContain("/bvc --first-valid draft");
    expect(stream).not.toHaveBeenCalled();
    expect(ideMessenger.postedMessages.map((m) => m.messageType)).not.toContain(
      "xynapse/runtimePrompt",
    );
    expect(ideMessenger.postedMessages).toContainEqual({
      messageType: "showToast",
      data: ["warning", expect.stringMatching(/planner is unavailable/)],
    });
  });

  it("does not submit a plan to a replacement model after a slow context request", async () => {
    const { editor, store, ideMessenger, stream } = await setup(
      "agent",
      "bvc",
      true,
    );
    ideMessenger.responseHandlers["context/getContextItems"] = async () => {
      triggerConfigUpdate({
        store,
        ideMessenger,
        editConfig(config) {
          const replacement = { ...model, title: "Replacement" };
          config.modelsByRole.chat = [replacement];
          config.selectedModelByRole.chat = replacement;
          return config;
        },
      });
      return [];
    };
    await sendInputWithMockedResponse(ideMessenger, "/bvc easy review", []);
    await waitFor(() => expect(store.getState().ui.showDialog).toBe(true));
    await waitFor(() => expect(editor.getText()).toContain("easy review"));
    expect(stream).not.toHaveBeenCalled();
    expect(ideMessenger.postedMessages.map((m) => m.messageType)).not.toContain(
      "xynapse/runtimePrompt",
    );
  });

  it.each([false, true])(
    "retries only the failed turn when switching chats=%s",
    async (switchChats) => {
      const { editor, store, ideMessenger, stream } = await setup(
        "plan",
        "bvc",
      );
      await sendInputWithMockedResponse(
        ideMessenger,
        "/bvc hard earlier task",
        [{ role: "assistant", content: "Finished the first task" }],
      );
      await waitFor(() =>
        expect(store.getState().session.isStreaming).toBe(false),
      );
      stream.mockImplementationOnce(async function* () {
        throw new Error("Synthetic provider failure");
      });
      ideMessenger.chatResponse = [
        { role: "assistant", content: "Second answer" },
      ];
      await act(async () => {
        editor.commands.insertContent("/bvc --first-valid second task");
      });
      fireEvent.keyDown(editor.view.dom, { key: "Enter", code: "Enter" });
      const retry = await screen.findByText("Resubmit last message");
      await waitFor(() => expect(editor.getText()).toContain("second task"));
      expect(store.getState().session.history).toHaveLength(2);
      await act(async () => {
        if (switchChats) store.dispatch(newSession());
        else store.dispatch(setMode("agent"));
      });
      fireEvent.click(retry);
      if (switchChats) {
        expect(stream).toHaveBeenCalledTimes(2);
        expect(store.getState().session.history).toHaveLength(0);
        return;
      }
      await waitFor(() => expect(stream).toHaveBeenCalledTimes(3));
      expect(stream.mock.calls[2][0].legacySlashCommandData).toMatchObject({
        input: "--first-valid second task",
        command: { name: "bvc", params: { bvcPreviewOnly: true } },
        historyIndex: 2,
      });
      expect(editor.getText()).toBe("");
      expect(store.getState().session.history).toHaveLength(4);
      expect(store.getState().session.history[1].message.content).toBe(
        "Finished the first task",
      );
    },
  );

  it.each([
    [true, "secondary", 0],
    [false, "secondary", 1],
    [true, "Enter", 1],
    [true, "Ctrl+Enter", 0],
  ] as const)(
    "uses the current profile when activeFile=%s via %s",
    async (activeFile, action, count) => {
      const { editor, ideMessenger, stream, requests } = await setup(
        "chat",
        "bvc",
        activeFile,
      );
      ideMessenger.responses["context/getContextItems"] = [
        {
          name: "file",
          content: "attached text",
          description: "",
          id: { providerTitle: "file", itemId: "test" },
          uri: { type: "file", value: "file:///test.ts" },
        },
      ];
      await act(async () => {
        editor.commands.insertContent("/bvc easy review");
      });
      if (action === "secondary")
        fireEvent.click(
          screen.getByText(activeFile ? /No active file/ : /Active file/),
        );
      else
        fireEvent.keyDown(editor.view.dom, {
          key: "Enter",
          code: "Enter",
          ctrlKey: action === "Ctrl+Enter",
        });
      await waitFor(() => expect(stream).toHaveBeenCalledOnce());
      expect(
        requests.mock.calls.filter(
          ([kind]) => kind === "context/getContextItems",
        ),
      ).toHaveLength(count);
      expect(
        stream.mock.calls[0][0].legacySlashCommandData?.contextItems,
      ).toHaveLength(count);
    },
  );
});
