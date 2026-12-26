import type { IDE } from "../../../../index.js";
import { joinPathsToUri } from "../../../../util/uri.js";
import { reportBlock } from "./report.js";

interface PlanOutput {
  ide: IDE;
  kind: "bvc" | "council";
  previewOnly: boolean;
  signal: AbortSignal;
  plan: string;
  discussion?: () => string;
}

// Avoid two commands choosing the same pair of output paths in this host.
// Prefer exclusive creation on hosts that can also protect against external writers.
const pending = new Set<string>();

function writeArtifact(ide: IDE, uri: string, text: string) {
  if (ide.writeNewFile) return ide.writeNewFile(uri, text);
  return ide.writeFile(uri, text);
}

async function reserve(workspace: string, input: PlanOutput) {
  const { kind, ide, signal } = input;
  // An IDE backed by remote storage may answer every existence probe with
  // "present". Fall back to an in-memory preview instead of looping forever.
  for (let n = 1; n <= 10 && !signal.aborted; n++) {
    const suffix = n === 1 ? "" : `-${n < 10 ? n : Date.now()}`;
    const name = `${kind}-plan${suffix}.md`;
    const discussionName = `${kind}-discussion${suffix}.md`;
    const uri = joinPathsToUri(workspace, name);
    const notes = joinPathsToUri(workspace, discussionName);
    if (
      pending.has(uri) ||
      (await ide.fileExists(uri)) ||
      (await ide.fileExists(notes))
    )
      continue;
    if (pending.has(uri)) continue;
    pending.add(uri);
    return { uri, notes, name, discussionName };
  }
  if (!signal.aborted) throw new Error("No free plan filename");
}

/** Writing, showing the editor and saving the audit log can fail independently. */
export async function* presentPlan(input: PlanOutput) {
  const { ide, kind, previewOnly, plan, signal, discussion } = input;
  let files: Awaited<ReturnType<typeof reserve>>;
  try {
    if (!previewOnly && !signal.aborted) {
      try {
        const [workspace] = await ide.getWorkspaceDirs();
        if (workspace && !signal.aborted) {
          files = await reserve(workspace, input);
          if (!files || signal.aborted) return;
          await writeArtifact(ide, files.uri, plan);
        }
      } catch {
        if (files) pending.delete(files.uri);
        files = undefined;
        yield "**Plan completed. Writing the plan failed.**\n";
      }
    }
    if (signal.aborted) return;
    if (!files) {
      try {
        await ide.showVirtualFile(`${kind}-plan.md`, plan);
        yield "**Plan opened in a temporary tab.**\n";
      } catch {
        yield `**Preview unavailable. Selected plan**\n\n${reportBlock(plan)}\n`;
      }
      return;
    }
    const filename = `\`${files.name}\``;
    try {
      await ide.openFile(files.uri);
      yield `**Plan saved and opened:** ${filename}\n`;
    } catch {
      yield `**Plan saved to ${filename}. The editor could not open it.**\n`;
    }
    if (discussion && !signal.aborted) {
      try {
        if (await ide.fileExists(files.notes)) {
          yield "**An existing discussion was preserved. The new plan is on disk.**\n";
          return;
        }
        if (signal.aborted) return;
        await writeArtifact(ide, files.notes, discussion());
        yield `**Discussion saved:** \`${files.discussionName}\`\n`;
      } catch {
        yield "**Discussion could not be saved. The plan is on disk.**\n";
      }
    }
  } finally {
    if (files) pending.delete(files.uri);
  }
}
