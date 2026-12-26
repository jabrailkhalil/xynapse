import * as fs from "node:fs";
import * as path from "node:path";
import { type LabHistoryItem } from "./protocol";
import {
  relativizeWorkspacePath,
  type LabArtifactInput,
  renderLabArtifacts,
  parseLabReportMetadata,
  extractCorePromptFromPlan,
  compactLabHistorySummary,
  inferLabHistoryKind,
} from "./labReports";

export function persistLabArtifacts(options: LabArtifactInput) {
  const { reportPath, planPath, report, plan, ...result } = renderLabArtifacts(
    options,
    new Date(),
  );
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, report, "utf8");
  if (options.incomplete || options.exitCode !== 0) {
    return { reportRelPath: result.reportRelPath, planRelPath: undefined };
  }
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.writeFileSync(planPath, plan, "utf8");
  return result;
}

export function isSameOrInsidePath(parent: string, child: string) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return (
    relative.length === 0 ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

export function listXynapseLabHistory(cwd: string): LabHistoryItem[] {
  const reportsDir = path.join(cwd, ".xynapse", "lab", "reports");
  const plansDir = path.join(cwd, ".xynapse", "lab", "core-plans");
  if (!fs.existsSync(reportsDir)) {
    return [];
  }

  const reportEntries = fs
    .readdirSync(reportsDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"),
    );

  const items = reportEntries
    .map((entry): LabHistoryItem | undefined => {
      const reportPath = path.join(reportsDir, entry.name);
      try {
        const raw = fs.readFileSync(reportPath, "utf8");
        const stat = fs.statSync(reportPath);
        const metadata = parseLabReportMetadata(raw);
        const incomplete = metadata.result === "Incomplete response";
        const artifactBase = path.basename(entry.name, ".md");
        const planPath = path.join(plansDir, `${artifactBase}-core-plan.md`);
        const hasPlan = !incomplete && fs.existsSync(planPath);
        const plan = hasPlan ? fs.readFileSync(planPath, "utf8") : "";
        const title =
          /^#\s+(.+)$/m.exec(raw)?.[1]?.trim() || "Xynapse Lab research";
        const task = metadata.task || title;
        const exitCode =
          metadata["exit code"] &&
          Number.isFinite(Number(metadata["exit code"]))
            ? Number(metadata["exit code"])
            : null;

        return {
          id: artifactBase,
          title,
          kind: inferLabHistoryKind(task, raw),
          task,
          model: metadata.model,
          exitCode,
          ...(incomplete ? { incomplete: true } : {}),
          route: metadata.route,
          createdAt: metadata.created || stat.birthtime.toISOString(),
          updatedAt: stat.mtime.toISOString(),
          reportRelPath: relativizeWorkspacePath(cwd, reportPath),
          planRelPath: hasPlan
            ? relativizeWorkspacePath(cwd, planPath)
            : undefined,
          corePrompt: plan ? extractCorePromptFromPlan(plan) : undefined,
          summary: compactLabHistorySummary(raw),
        };
      } catch {
        return undefined;
      }
    })
    .filter((item): item is LabHistoryItem => item !== undefined);

  return items
    .sort((a, b) => {
      const bTime = new Date(b.createdAt ?? b.updatedAt ?? 0).getTime();
      const aTime = new Date(a.createdAt ?? a.updatedAt ?? 0).getTime();
      return bTime - aTime;
    })
    .slice(0, 100);
}

export function resolveXynapseLabArtifactPath(cwd: string, relPath?: string) {
  if (!relPath || path.isAbsolute(relPath)) {
    return undefined;
  }

  const normalizedRelPath = relPath.replace(/[\\/]+/g, path.sep);
  const labRoot = path.join(cwd, ".xynapse", "lab");
  const resolved = path.resolve(cwd, normalizedRelPath);
  if (!isSameOrInsidePath(labRoot, resolved) || !fs.existsSync(resolved)) {
    return undefined;
  }
  return resolved;
}
