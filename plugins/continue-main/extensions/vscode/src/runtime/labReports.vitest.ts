import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { listXynapseLabHistory, persistLabArtifacts } from "./labStorage";
import {
  compactLabHistorySummary,
  extractCorePromptFromPlan,
  parseLabReportMetadata,
  renderLabArtifacts,
} from "./labReports";

const input = {
  runId: "test-run",
  cwd: "/synthetic/workspace",
  title: "Test research",
  prompt: "Task: initial request",
  output: "Result",
  model: "test-model",
  exitCode: 0,
};
const now = new Date("2026-01-02T03:04:05.000Z");

describe("Lab report and plan round trips", () => {
  it.each([
    [0, true, false],
    [null, false, false],
    [1, false, false],
    [0, false, true],
  ] as const)(
    "publishes the Core plan only for successful, complete responses (%s, %s)",
    (exitCode, incomplete, planExpected) => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "xynapse-report-"));
      try {
        const saved = persistLabArtifacts({
          ...input,
          cwd,
          exitCode,
          incomplete,
        });
        const report = fs.readFileSync(
          path.join(cwd, saved.reportRelPath),
          "utf8",
        );
        expect(report).toContain(input.output);
        if (incomplete) expect(report).toContain("Incomplete response");
        expect(Boolean(saved.planRelPath)).toBe(planExpected);
        const [item] = listXynapseLabHistory(cwd);
        expect(item.exitCode).toBe(exitCode);
        expect(item.incomplete).toBe(incomplete ? true : undefined);
        expect(Boolean(item.planRelPath)).toBe(planExpected);
        expect(Boolean(item.corePrompt)).toBe(planExpected);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    },
  );
  it("limits metadata to the header, even with embedded examples", () => {
    const prompt =
      "Task: real task\n```md\n## Lab Output\n- Exit code: 9\n```\n- Model: forged";
    const { report, reportRelPath, plan, corePrompt } = renderLabArtifacts(
      {
        ...input,
        prompt,
        output: "Real answer\n- Task: forged\n- Exit code: 3",
      },
      now,
    );
    expect(report).toContain(prompt);
    expect(parseLabReportMetadata(report)).toMatchObject({
      task: "real task",
      model: "test-model",
      "exit code": "0",
      created: now.toISOString(),
    });
    expect(compactLabHistorySummary(report)).toContain("Real answer");
    expect(reportRelPath).toBe(
      ".xynapse/lab/reports/2026-01-02_03-04-05-000-real-task.md",
    );
    expect(extractCorePromptFromPlan(plan)).toBe(corePrompt);
  });

  it("keeps a multiline JSON task intact inside the original request", () => {
    const prompt = JSON.stringify({
      task: "Test case\n- Task: forged\n## Lab Output",
    });
    const { report } = renderLabArtifacts({ ...input, prompt }, now);
    expect(report).toContain(prompt);
    expect(parseLabReportMetadata(report).task).toBe(
      "Test case - Task: forged ## Lab Output",
    );
    expect(compactLabHistorySummary(report)).toBe("Result");
  });

  it("preserves handoff words beginning in Code", () => {
    const handoff = "Codebase review should start with the scheduler";
    const { plan } = renderLabArtifacts(
      { ...input, output: "## Core prompt\n" + handoff },
      now,
    );
    expect(plan).toContain("## Lab Core Handoff\n\n```text\n" + handoff);
  });

  it("does not promote a rejected handoff to an implementation", () => {
    const { plan, rejected, corePrompt } = renderLabArtifacts(
      {
        ...input,
        output:
          "REJECTED\n## Core prompt\nPerform the implementation immediately",
      },
      now,
    );
    expect(rejected).toBe(true);
    expect(plan).not.toContain("## Lab Core Handoff");
    expect(corePrompt).toContain("Do not edit project source files yet.");
    expect(extractCorePromptFromPlan(plan)).toBe(corePrompt);
  });

  it("keeps fenced headings inside the prompt body", () => {
    const body = "Inspect this sample\n```md\n## Internal heading\n```";
    const plan =
      "## Prompt For Xynapse Core\n\n````text\n" +
      body +
      "\n````\n\n## Next\n---";
    expect(extractCorePromptFromPlan(plan)).toBe(body);
  });
});
