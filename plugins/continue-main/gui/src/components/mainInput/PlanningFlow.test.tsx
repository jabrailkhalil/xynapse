import { act, fireEvent, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import type { InputModifiers, MessageModes } from "core";
import type { ToCoreProtocol } from "core/protocol";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppSelector } from "../../redux/hooks";
import { setMode } from "../../redux/slices/sessionSlice";
import { streamResponseThunk } from "../../redux/thunks/streamResponse";
import { getRootStateWithXynapse } from "../../redux/thunks/streamResponseTestUtils";
import { createMockStore } from "../../util/test/mockStore";
import InputToolbar from "./InputToolbar";
import { PromptBlock } from "./TipTapEditor/extensions/Prompt/PromptBlock";
import { resolvePlanningInput } from "./TipTapEditor/utils/planningInput";

let activeEditor: Editor | undefined;
vi.mock("../../pages/gui/Chat", () => ({ MAIN_EDITOR_INPUT_ID: "main" }));
vi.mock("../modelSelection/ModelSelect", () => ({ default: () => null }));
vi.mock("../ModeSelect", () => ({ ModeSelect: () => null }));
vi.mock("./ContextStatus", () => ({ default: () => null }));
vi.mock("../gui/Tooltip", () => ({
  ToolTip: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../redux/util/getBaseSystemMessage", () => ({
  getBaseSystemMessage: () => "Plan only",
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

function Dialog() {
  const { showDialog, dialogMessage } = useAppSelector((state) => state.ui);
  return showDialog ? dialogMessage : null;
}

const marker = "synthetic-profile-only-field";
const task = "Check <p> literally and preserve 0";
function setup(mode: MessageModes, activeFile?: "activeFile" | "currentFile") {
  const state = getRootStateWithXynapse();
  state.session.mode = mode;
  state.session.id = "test";
  if (activeFile) {
    // Older serialized profiles used a string switch instead of a provider.
    state.config.config.experimental = {};
    Object.assign(state.config.config.experimental, {
      defaultContext:
        activeFile === "activeFile"
          ? [activeFile]
          : [{ name: activeFile, params: {} }],
    });
  }
  state.config.config.slashCommands = ["bvc", "council"].map((name) => ({
    name,
    description: "Planner",
    isLegacy: true,
    source: "built-in-legacy" as const,
    sourceFile: marker,
    params: { headers: { Authorization: marker } },
  }));
  const commands = state.config.config.slashCommands;
  const store = createMockStore(state);
  const messenger = store.mockIdeMessenger;
  const file = Object.freeze({
    name: "Test file",
    description: "Active file",
    content: "return 0",
    id: { providerTitle: "currentFile", itemId: "test" },
    uri: { type: "file" as const, value: "file:///test.ts" },
  });
  messenger.responses["context/getContextItems"] = [file];
  const request = vi.spyOn(messenger, "request");
  messenger.responses["llm/compileChat"] = {
    compiledChatMessages: [{ role: "user", content: task }],
    didPrune: false,
    contextPercentage: 0.1,
  };
  const stream = vi.fn(async function* (
    _request: ToCoreProtocol["llm/streamChat"][0],
  ) {
    yield [{ role: "assistant" as const, content: "A draft" }];
    return undefined;
  });
  messenger.llmStreamChat = stream;
  const editor = new Editor({
    extensions: [Document, Paragraph, Text, PromptBlock],
  });
  activeEditor = editor;

  let dispatched: Promise<unknown> | undefined;
  const send = (modifiers: InputModifiers) => {
    const request = resolvePlanningInput(editor.getJSON(), commands);
    if (!request || "error" in request)
      throw Error("Planner was not recognized");
    const editorState = request.input;
    dispatched = streamResponseThunk({ editorState, modifiers })(
      store.dispatch,
      () => store.getState() as typeof state,
      { ideMessenger: messenger },
    );
  };
  const view = render(
    <Provider store={store}>
      <InputToolbar
        editor={editor}
        isMainInput
        activeKey={null}
        onEnter={send}
      />
      <Dialog />
    </Provider>,
  );

  async function submitted() {
    await act(async () => {
      await Promise.resolve();
      await dispatched;
    });
    expect(stream).toHaveBeenCalledOnce();
    const [payload] = stream.mock.calls[0];
    expect(payload.completionOptions.tools).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain(marker);
    expect(JSON.stringify(request.mock.calls)).not.toContain(marker);
    expect(view.container.innerHTML).not.toContain(marker);
    return payload.legacySlashCommandData!;
  }
  return { editor, send, submitted, stream, request, file, store };
}

describe("planning from the TipTap editor through Redux", () => {
  afterEach(() => {
    activeEditor?.destroy();
    activeEditor = undefined;
    vi.restoreAllMocks();
  });

  it.each([
    ["bvc", "--first-valid keep 0", "plan"],
    ["bvc", "--pairwise keep 0", "full"],
    ["council", "hard check this", "background"],
    ["council", "easy keep 0", "agent"],
  ] as const)("routes /%s %s in %s mode", async (name, input, mode) => {
    const { editor, send, submitted } = setup(mode);
    editor.commands.insertContent({
      type: "text",
      text: "/" + name + " " + input,
    });
    act(() => send({ useCodebase: false, noContext: true }));
    const result = await submitted();
    expect(result.command.name).toBe(name);
    expect(result.input).toBe(input);
    expect(result.command.params?.bvcPreviewOnly).toBe(
      mode === "plan" || mode === "background" ? true : undefined,
    );
  });

  it.each(["BVC", "Council"] as const)(
    "passes %s dialog settings through a real prompt block",
    async (label) => {
      const { submitted, request } = setup("plan");
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.change(screen.getByLabelText(/^Task/), {
        target: { value: task },
      });
      if (label === "BVC") {
        fireEvent.change(screen.getByLabelText("Planning Budget"), {
          target: { value: "first-valid" },
        });
        fireEvent.change(screen.getByLabelText("Call limit"), {
          target: { value: "2" },
        });
      } else {
        fireEvent.change(screen.getByLabelText("Discussion Depth"), {
          target: { value: "hard" },
        });
      }
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      const result = await submitted();
      expect(result.command.name).toBe(label.toLowerCase());
      expect(result.command.params).toEqual({ bvcPreviewOnly: true });
      const [json, ...lines] = result.input.split("\n");
      expect(lines.join("\n")).toBe(task);
      const config = JSON.parse(json);
      expect(config.roles).toHaveLength(4);
      expect(config.saveDiscussion).toBe(false);
      if (label === "BVC") {
        expect(config.bvcParams).toEqual({ mode: "first-valid", maxCalls: 2 });
      } else {
        expect(config.difficulty).toBe("hard");
        expect(config.bvcParams).toBeUndefined();
      }
      const compile = request.mock.calls.find(
        ([type]) => type === "llm/compileChat",
      );
      expect(
        request.mock.calls.some(([type]) => type === "context/getContextItems"),
      ).toBe(false);
      expect(compile).toBeUndefined();
    },
  );

  it.each([
    ["chat", "full"],
    ["agent", "plan"],
  ] as const)(
    "keeps a preview restriction across %s to %s mode changes",
    async (start, end) => {
      const { store, submitted } = setup(start);
      fireEvent.click(screen.getByRole("button", { name: "BVC" }));
      if (start === "chat")
        expect(screen.getByText(/Edit or Full/)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Task to Plan"), {
        target: { value: task },
      });
      act(() => {
        store.dispatch(setMode(end));
      });
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      expect((await submitted()).command.params).toEqual({
        bvcPreviewOnly: true,
      });
    },
  );

  it("keeps the existing draft separate from a dialog task", async () => {
    const { editor, submitted } = setup("agent");
    editor.commands.insertContent({ type: "text", text: "Existing draft" });
    fireEvent.click(screen.getByRole("button", { name: "Council" }));
    fireEvent.change(screen.getByLabelText("Task"), {
      target: { value: task },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const result = await submitted();
    const [json, ...lines] = result.input.split("\n");
    expect(JSON.parse(json).saveDiscussion).toBe(true);
    expect(lines).toEqual(["Existing draft", task]);
  });

  it.each(["activeFile", "currentFile"] as const)(
    "requests the current file once with the %s default",
    async (setting) => {
      const { submitted, request } = setup("plan", setting);
      fireEvent.click(screen.getByRole("button", { name: "BVC" }));
      fireEvent.change(screen.getByLabelText("Task to Plan"), {
        target: { value: task },
      });
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      const result = await submitted();
      const context = request.mock.calls.filter(
        ([type]) => type === "context/getContextItems",
      );
      expect(context).toHaveLength(1);
      expect(context[0][1]).toMatchObject({ name: "currentFile" });
      expect(result.contextItems).toHaveLength(1);
    },
  );

  it.each(["activeFile", "currentFile"] as const)(
    "honors noContext with the %s default",
    async (setting) => {
      const { editor, send, submitted, request } = setup("plan", setting);
      editor.commands.insertContent({
        type: "text",
        text: "/bvc Review the design",
      });
      act(() => send({ useCodebase: false, noContext: true }));
      expect((await submitted()).contextItems).toEqual([]);
      expect(
        request.mock.calls.some(([type]) => type === "context/getContextItems"),
      ).toBe(false);
    },
  );

  it("can reuse a readonly current file response without changing it", async () => {
    const { editor, send, submitted, file } = setup("plan");
    editor.commands.insertContent({
      type: "text",
      text: "/bvc Review the file",
    });
    act(() => send({ useCodebase: false, noContext: false }));
    const result = await submitted();
    expect(result.contextItems[0].id.providerTitle).toBe("file");
    expect(file.id.providerTitle).toBe("currentFile");
  });

  it("cancels the dialog without sending or erasing an existing draft", async () => {
    const { editor, stream } = setup("agent");
    editor.commands.insertContent({ type: "text", text: "Keep draft" });
    fireEvent.click(screen.getByRole("button", { name: "BVC" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => {});
    expect(editor.getText()).toBe("Keep draft");
    expect(stream).not.toHaveBeenCalled();
  });
});
