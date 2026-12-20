import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { IdeMessengerProvider } from "../../context/IdeMessenger";
import { MockIdeMessenger } from "../../context/MockIdeMessenger";
import { XynapseLabHistoryView } from "./LabHistory";

function mount(messenger: MockIdeMessenger) {
  return render(
    <MemoryRouter>
      <IdeMessengerProvider messenger={messenger}>
        <XynapseLabHistoryView />
      </IdeMessengerProvider>
    </MemoryRouter>,
  );
}

describe("Lab history", () => {
  it("keeps a partial report visible without offering an unfinished Core plan", async () => {
    const messenger = new MockIdeMessenger();
    messenger.responses["xynapse/listLabHistory"] = {
      items: [
        {
          id: "partial",
          task: "Review",
          title: "Partial response",
          kind: "audit",
          exitCode: 0,
          incomplete: true,
          reportRelPath: "partial.md",
          planRelPath: "stale.md",
          corePrompt: "stale handoff",
        },
      ],
    };
    mount(messenger);
    expect(await screen.findByText("incomplete")).toBeInTheDocument();
    expect(screen.queryByText("done")).toBeNull();
    expect(screen.getByRole("button", { name: "Report" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Core plan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy Core prompt" })).toBeNull();
  });

  it("explains that previews are temporary without offering a nonexistent report", async () => {
    const messenger = new MockIdeMessenger();
    messenger.responses["xynapse/listLabHistory"] = { items: [] };
    mount(messenger);
    expect(
      await screen.findByText(/previews open temporarily/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
  });

  it("recovers from loading errors and distinguishes unknown outcomes from successful runs", async () => {
    const marker = "synthetic-private-diagnostic";
    const messenger = new MockIdeMessenger();
    messenger.responses["xynapse/listLabHistory"] = {
      items: [],
      error: marker,
    };
    const { container } = mount(messenger);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load",
    );
    expect(screen.queryByText(/No saved Lab reports/)).toBeNull();
    const item = {
      id: "1",
      task: "Check",
      title: "A run",
      kind: "audit",
      reportRelPath: "report.md",
    };
    messenger.responses["xynapse/listLabHistory"] = { items: [item] };
    fireEvent.click(screen.getByText("Refresh"));
    expect(await screen.findByText("status unknown")).toBeInTheDocument();
    expect(screen.queryByText("done")).toBeNull();
    messenger.responseHandlers["xynapse/openLabArtifact"] = async () => {
      throw Error(marker);
    };
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not open",
    );
    expect(container.innerHTML).not.toContain(marker);
    messenger.responses["xynapse/listLabHistory"] = {
      items: [{ ...item, exitCode: 0 }],
    };
    fireEvent.click(screen.getByText("Refresh"));
    expect(await screen.findByText("done")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter Lab history"), {
      target: { value: "Other" },
    });
    expect(
      screen.getByText("No reports match this search."),
    ).toBeInTheDocument();
  });
});
