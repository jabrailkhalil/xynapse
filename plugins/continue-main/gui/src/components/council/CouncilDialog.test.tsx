import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import CouncilDialog from "./CouncilDialog";
import { LabVerificationForm } from "../claw/LabVerificationForm";

const store = vi.hoisted(() => ({
  modelsByRole: {
    chat: [{ title: "Test model" }],
    embed: [{ title: "Embedding only" }],
    autocomplete: [{ title: "Autocomplete only" }],
  },
}));
vi.mock("../../redux/hooks", () => ({
  useAppSelector: () => store,
}));

function dialog(mode: "bvc" | "council") {
  const submit = vi.fn();
  render(<CouncilDialog mode={mode} onClose={vi.fn()} onSubmit={submit} />);
  fireEvent.change(screen.getByPlaceholderText(/^Describe/), {
    target: { value: "Fix empty values" },
  });
  return submit;
}

describe("BVC strategy selector", () => {
  it("shows how drafting and comparing share the cap without changing it", () => {
    dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    const limit = screen.getByLabelText("Call limit");
    expect(
      screen.getByText("4 proposals · 12 of 12 comparison slots"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/allow 16 calls/)).not.toBeInTheDocument();
    fireEvent.change(limit, { target: { value: "12" } });
    expect(
      screen.getByText("4 proposals · 8 of 12 comparison slots"),
    ).toBeInTheDocument();
    expect(screen.getByText(/allow 16 calls/)).toBeInTheDocument();
    fireEvent.change(limit, { target: { value: "4" } });
    expect(
      screen.getByText("4 proposals · 0 of 12 comparison slots"),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("at least 9 calls");
    expect(limit).toHaveValue("4");
  });

  it.each(["council", "bvc"] as const)(
    "connects the visible task and strategy labels in %s",
    (mode) => {
      dialog(mode);
      const task = screen.getByPlaceholderText(/^Describe/);
      const budget = screen.getByLabelText(
        mode === "bvc" ? "Planning Budget" : "Discussion Depth",
      );
      expect(
        (
          screen.getByText(
            mode === "bvc" ? "Task to Plan" : "Task",
          ) as HTMLLabelElement
        ).control,
      ).toBe(task);
      expect(
        (
          screen.getByText(
            mode === "bvc" ? "Planning Budget" : "Discussion Depth",
          ) as HTMLLabelElement
        ).control,
      ).toBe(budget);
    },
  );

  it("keeps the fixed-limit order separate from the optional Markdown correction", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    const checkbox = screen.getByRole("checkbox", {
      name: /Fix shifted plan headings/i,
    });
    expect(checkbox).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Comparison schedule"), {
      target: { value: "known" },
    });
    expect(
      screen.getByText(/retains every greedy decision/),
    ).toBeInTheDocument();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "pairwise",
      maxCalls: 12,
      pairwiseObjective: "known",
      normalizeProposalHeadings: true,
    });
  });
  it("can request only the formatting correction for first eligible", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "first-valid" },
    });
    expect(screen.queryByLabelText("Comparison schedule")).toBeNull();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Fix shifted plan headings/i }),
    );
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "first-valid",
      normalizeProposalHeadings: true,
    });
  });
  it.each([16, 10])("sends Guarded order with a %i-call limit", (limit) => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    const schedule = screen.getByLabelText("Comparison schedule");
    expect(schedule).toHaveValue("calls");
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: String(limit) },
    });
    expect(screen.getByRole("option", { name: "Guarded order" })).toBeEnabled();
    fireEvent.change(schedule, { target: { value: "guarded" } });
    expect(
      screen.getByText(/same votes, including failures/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "pairwise",
      pairwiseObjective: "guarded",
      ...(limit === 16 ? {} : { maxCalls: limit }),
    });
  });

  it("saves a capped comparison strategy and warns if all distinct plans cannot finish", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "8" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("at least 9 calls");
    fireEvent.change(screen.getByLabelText("Comparison schedule"), {
      target: { value: "coverage" },
    });
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "pairwise",
      maxCalls: 8,
      pairwiseObjective: "coverage",
    });
  });

  it("keeps relative prompt scheduling available at a full budget", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    fireEvent.change(screen.getByLabelText("Comparison schedule"), {
      target: { value: "prompt" },
    });
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "pairwise",
      pairwiseObjective: "prompt",
    });
  });

  it("clamps the cap to a smaller pool and resets it for a new strategy", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Comparison schedule"), {
      target: { value: "coverage" },
    });
    fireEvent.click(screen.getByLabelText("Remove Tester"));
    expect(screen.getByLabelText("Call limit")).toHaveValue("9");
    expect(screen.getByLabelText("Comparison schedule")).toHaveValue("calls");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "first-valid" },
    });
    expect(screen.queryByLabelText("Comparison schedule")).toBeNull();
    expect(screen.getByLabelText("Call limit")).toHaveValue("3");
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toEqual({
      mode: "first-valid",
      maxCalls: 1,
    });
  });

  it.each([
    ["first-valid", "1"],
    ["pairwise", "5"],
  ])("keeps an explicit %s cap when removing or adding roles", (mode, cap) => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: mode },
    });
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: cap },
    });
    fireEvent.click(screen.getByLabelText("Remove Tester"));
    expect(screen.getByLabelText("Call limit")).toHaveValue(cap);
    const draft = screen.getByPlaceholderText(/role/i);
    fireEvent.change(draft, { target: { value: "QA" } });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(screen.getByLabelText("Model for QA")).toBeInTheDocument();
    expect(screen.getByLabelText("Call limit")).toHaveValue(cap);
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toMatchObject({
      mode,
      maxCalls: Number(cap),
    });
  });

  it("keeps the minimum pairwise cap until the user raises it", () => {
    dialog("bvc");
    fireEvent.click(screen.getByLabelText("Remove Tester"));
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "3" },
    });
    expect(screen.getByText(/raise the call limit/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/role/i)).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Call limit"), {
      target: { value: "4" },
    });
    expect(screen.getByPlaceholderText(/role/i)).toBeEnabled();
  });

  it("ignores corrupt persisted values and preserves the task while editing settings", () => {
    localStorage.setItem(
      "bvc-settings",
      JSON.stringify({
        tauVote: "bad",
        bRes: 0,
        forceCouncil: true,
        mode: "fixed",
      }),
    );
    try {
      const submit = dialog("bvc");
      fireEvent.click(screen.getByText("Critique settings"));
      fireEvent.change(screen.getByLabelText(/Voting Threshold/), {
        target: { value: "0.9" },
      });
      expect(screen.getByText("Save")).toBeDisabled();
      fireEvent.change(screen.getByLabelText(/Critical Threshold/), {
        target: { value: "0.95" },
      });
      fireEvent.click(screen.getByText("Save"));
      expect(screen.getByLabelText("Task to Plan")).toHaveValue(
        "Fix empty values",
      );
      fireEvent.click(screen.getByText("Run"));
      expect(submit.mock.calls[0][0].bvcParams).toEqual({
        mode: "council",
        tauVote: 0.9,
        tauCrit: 0.95,
        tauCovBase: 0.5,
        kMax: 2,
        bRes: 1,
      });
    } finally {
      localStorage.removeItem("bvc-settings");
    }
  });

  it("keeps the normal council as the default", () => {
    const submit = dialog("bvc");
    expect(screen.getByText("Easy (up to 5 calls)")).toBeInTheDocument();
    expect(screen.getByText("Medium (up to 9 calls)")).toBeInTheDocument();
    expect(screen.getByText("Hard (up to 13 calls)")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams.mode).toBe("council");
  });

  it("uses the saved additional calls and updated roles in the displayed BVC budget", () => {
    try {
      const submit = dialog("bvc");
      fireEvent.click(screen.getByText("Critique settings"));
      fireEvent.change(screen.getByLabelText(/Additional Calls/), {
        target: { value: "3" },
      });
      fireEvent.click(screen.getByText("Save"));
      expect(screen.getByText("Medium (up to 11 calls)")).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("Remove Tester"));
      expect(screen.getByText("Medium (up to 9 calls)")).toBeInTheDocument();
      fireEvent.click(screen.getByText("Run"));
      expect(submit.mock.calls[0][0].bvcParams.bRes).toBe(3);
    } finally {
      localStorage.removeItem("bvc-settings");
    }
  });

  it("shows the live cap, restricts roles and submits the actual selection", () => {
    const submit = dialog("bvc");
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    expect(screen.getByText("Pairwise (up to 16 calls)")).toBeTruthy();
    expect(screen.getByLabelText("Add role")).toBeDisabled();
    fireEvent.click(screen.getAllByTitle("Remove role")[0]);
    expect(screen.getByText("Pairwise (up to 9 calls)")).toBeTruthy();
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].roles).toHaveLength(3);
    expect(submit.mock.calls[0][0].bvcParams).toEqual({ mode: "pairwise" });
  });

  it("leaves free council independent of BVC", () => {
    const submit = dialog("council");
    expect(screen.getByText("Medium (1 critique round)")).toBeInTheDocument();
    expect(screen.getByText("Hard (2 critique rounds)")).toBeInTheDocument();
    expect(screen.queryByText(/Pairwise/)).toBeNull();
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].bvcParams).toBeUndefined();
  });

  it("keeps all eight roles and requires an explicit reduction before pairwise", () => {
    const submit = dialog("bvc");
    const name = screen.getByLabelText("New role name");
    const add = screen.getByRole("button", { name: "Add role" });
    fireEvent.change(name, { target: { value: "  Tester  " } });
    expect(add).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("already listed");
    for (const role of [
      "Security",
      "Design",
      "Performance",
      "Review ".repeat(18).trim(),
    ]) {
      fireEvent.change(name, { target: { value: role } });
      fireEvent.keyDown(name, { key: "Enter" });
      expect(screen.getByLabelText("Model for " + role)).toHaveValue(
        "Test model",
      );
    }
    expect(screen.getByText("Roles & Models (8/8)")).toBeInTheDocument();
    expect(add).toBeDisabled();
    expect(name).toBeDisabled();
    expect(screen.getByRole("option", { name: /Pairwise/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "first-valid" },
    });
    expect(screen.getByLabelText("Call limit")).toHaveValue("8");
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    const config = submit.mock.calls[0][0];
    expect(config.roles).toHaveLength(8);
    expect(config.roles[4].name).toBe("Security");
    expect(config.bvcParams).toEqual({ mode: "first-valid" });
  });

  it("retains two distinct roles and updates the comparison budget", () => {
    const submit = dialog("bvc");
    fireEvent.click(screen.getByLabelText("Remove Architect"));
    fireEvent.click(screen.getByLabelText("Remove Tester"));
    expect(screen.queryByTitle("Remove role")).toBeNull();
    fireEvent.change(screen.getByLabelText("Planning Budget"), {
      target: { value: "pairwise" },
    });
    expect(screen.getByLabelText("Call limit")).toHaveValue("4");
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(submit.mock.calls[0][0].roles).toEqual([
      { name: "Developer", modelTitle: "Test model" },
      { name: "Reviewer", modelTitle: "Test model" },
    ]);
  });

  it("only lists generative models and prevents persistence in preview mode", () => {
    const submit = vi.fn();
    render(
      <CouncilDialog
        mode="bvc"
        previewOnly
        onClose={vi.fn()}
        onSubmit={submit}
      />,
    );
    expect(screen.queryByText("Save discussion")).toBeNull();
    expect(screen.queryByText("Embedding only")).toBeNull();
    expect(screen.queryByText("Autocomplete only")).toBeNull();
    expect(screen.getByLabelText("Model for Developer")).toHaveValue(
      "Test model",
    );
    fireEvent.change(screen.getByPlaceholderText(/^Describe/), {
      target: { value: "Task" },
    });
    fireEvent.click(screen.getByText("Run"));
    expect(submit.mock.calls[0][0].saveDiscussion).toBe(false);
  });

  it("gives Lab a separate read-only candidate form", () => {
    const submit = vi.fn();
    render(<LabVerificationForm onClose={vi.fn()} onSubmit={submit} />);
    expect(screen.queryByLabelText("Planning Budget")).toBeNull();
    expect(screen.getByText("Prepare check")).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Candidate answer/), {
      target: { value: "  This passes  " },
    });
    fireEvent.click(screen.getByText("Prepare check"));
    expect(submit).toHaveBeenCalledWith("This passes");
  });
});
