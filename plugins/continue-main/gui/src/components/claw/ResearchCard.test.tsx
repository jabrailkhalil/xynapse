import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Message } from "core/protocol/messenger";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IdeMessenger, IdeMessengerProvider } from "../../context/IdeMessenger";
import { getRootStateWithXynapse } from "../../redux/thunks/streamResponseTestUtils";
import { createMockStore } from "../../util/test/mockStore";
import { XynapseResearchCard } from "./ResearchCard";

const privateText = "synthetic-private-profile-field";
const task = "Check <p> literally and keep 0";

function setup() {
  const state = getRootStateWithXynapse();
  state.session.mode = "full";
  const model = {
    ...state.config.config.selectedModelByRole.chat!,
    title: "Test model",
    provider: "openai",
    apiKey: privateText,
    requestOptions: { headers: { Authorization: privateText } },
  };
  state.config.config.selectedModelByRole.chat = model;
  state.config.config.modelsByRole.chat = [model];
  state.config.config.slashCommands = ["bvc", "council"].map((name) => ({
    name,
    description: "Planner",
    source: "built-in-legacy" as const,
    isLegacy: true,
    sourceFile: privateText,
    params: { apiKey: privateText },
  }));
  const posted: Message[] = [];
  vi.stubGlobal("vscode", { postMessage: (msg: Message) => posted.push(msg) });
  const messenger = new IdeMessenger();
  const store = createMockStore(state);
  const view = render(
    <Provider store={store}>
      <IdeMessengerProvider messenger={messenger}>
        <XynapseResearchCard />
      </IdeMessengerProvider>
    </Provider>,
  );

  function open(mode: "BVC" | "Council") {
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp("^" + mode) }),
    );
    fireEvent.change(screen.getByLabelText(/^Task/), {
      target: { value: task },
    });
    expect(screen.queryByText("Save discussion")).not.toBeInTheDocument();
    expect(screen.getByText(/Edit or Full/)).toBeInTheDocument();
  }
  function run() {
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const msg = posted.at(-1)!;
    expect(msg.messageType).toBe("llm/streamChat");
    expect(JSON.stringify(msg)).not.toContain(privateText);
    return msg;
  }
  async function send(id: string, ...frames: unknown[]) {
    await act(async () => {
      for (const data of frames) {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { messageType: "llm/streamChat", messageId: id, data },
          }),
        );
      }
    });
  }
  return { ...view, open, run, posted, send };
}

const chunk = (content: string, role = "assistant") => ({
  status: "success",
  done: false,
  content: { role, content },
});
const done = { status: "success", done: true };

describe("Lab previews through the webview bridge", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["BVC", "Council"] as const)(
    "sends the selected %s setup as an unsaved preview",
    async (mode) => {
      const { open, run, send, posted, container } = setup();
      open(mode);
      if (mode === "BVC") {
        fireEvent.change(screen.getByLabelText("Planning Budget"), {
          target: { value: "pairwise" },
        });
        fireEvent.change(screen.getByLabelText("Call limit"), {
          target: { value: "9" },
        });
        fireEvent.change(screen.getByLabelText("Comparison schedule"), {
          target: { value: "guarded" },
        });
      } else {
        fireEvent.change(screen.getByLabelText("Discussion Depth"), {
          target: { value: "hard" },
        });
      }
      const { messageId, data } = run();
      expect(data.title).toBe("Test model");
      expect(data.messages).toEqual([{ role: "user", content: task }]);
      expect(data.completionOptions).toEqual({});
      const { command, input } = data.legacySlashCommandData;
      expect(command.name).toBe(mode.toLowerCase());
      expect(command.params).toEqual({ bvcPreviewOnly: true });
      const [json, text] = input.split("\n");
      expect(text).toBe(task);
      const params = JSON.parse(json);
      expect(params.saveDiscussion).toBe(false);
      expect(params.roles).toHaveLength(4);
      if (mode === "BVC") {
        expect(params.bvcParams).toEqual({
          mode: "pairwise",
          maxCalls: 9,
          pairwiseObjective: "guarded",
        });
      } else {
        expect(params.difficulty).toBe("hard");
        expect(params.bvcParams).toBeUndefined();
      }
      await send(
        messageId,
        chunk(privateText, "thinking"),
        chunk("Visible result"),
        done,
      );
      expect(screen.getByRole("status")).toHaveTextContent("done");
      expect(screen.getByText("Visible result")).toBeInTheDocument();
      expect(container.innerHTML).not.toContain(privateText);
      expect(posted).toHaveLength(1);
    },
  );

  it.each([[], [chunk("   ")], [chunk(privateText, "thinking")]])(
    "does not mark an empty preview as complete",
    async (...frames) => {
      const { open, run, send, posted } = setup();
      open("BVC");
      await send(run().messageId, ...frames, done);
      expect(screen.getByRole("status")).toHaveTextContent("error");
      expect(screen.getByText(/no preview text/)).toBeInTheDocument();
      expect(posted).toHaveLength(1);
    },
  );

  it("stops a silent stream, ignores late output and permits a fresh run", async () => {
    const { open, run, send, posted } = setup();
    open("BVC");
    const { messageId } = run();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(posted[1]).toEqual({
      messageType: "abort",
      messageId,
      data: undefined,
    });
    expect(screen.getByText(/Preview cancelled/)).toBeInTheDocument();
    open("Council");
    const second = run();
    await send(messageId, chunk("Stale"), done);
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByText("Stale")).toBeNull();
    await send(second.messageId, chunk("Fresh"), done);
    expect(screen.getByText("Fresh")).toBeInTheDocument();
    expect(posted).toHaveLength(3);
  });

  it("cancels the host on unmount", () => {
    const { open, run, unmount, posted } = setup();
    open("Council");
    const { messageId } = run();
    unmount();
    expect(posted.map((msg) => [msg.messageType, msg.messageId])).toEqual([
      ["llm/streamChat", messageId],
      ["abort", messageId],
    ]);
  });

  it("does not print a provider failure or its private details", async () => {
    const { open, run, send, container } = setup();
    open("BVC");
    await send(run().messageId, {
      status: "error",
      done: true,
      error: privateText,
    });
    expect(screen.getByText(/preview failed/)).toBeInTheDocument();
    expect(container.innerHTML).not.toContain(privateText);
  });
});
