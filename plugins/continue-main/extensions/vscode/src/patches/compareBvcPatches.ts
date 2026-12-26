import * as path from "node:path";
import * as vscode from "vscode";
import { decodePatch, maxPatchBytes, patchChoices } from "./patchChoices";

/** Only user-picked local files. Never apply or transmit a proposed change. */
export async function compareBvcPatches() {
  const ui = vscode.window;
  const files = await ui.showOpenDialog({
    title: "Compare 2–4 patches for the same change",
    openLabel: "Compare locally",
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    filters: { "Unified diffs": ["diff", "patch"] },
  });
  if (!files) return;
  if (
    files.length < 2 ||
    files.length > 4 ||
    files.some((u) => u.scheme !== "file")
  ) {
    await ui.showWarningMessage("Select 2–4 local .patch or .diff files.");
    return;
  }
  const key = (uri: vscode.Uri) =>
    process.platform === "win32" ? uri.fsPath.toLowerCase() : uri.fsPath;
  const paths = new Set(files.map(key));
  if (paths.size !== files.length) {
    await ui.showWarningMessage("Select each file only once.");
    return;
  }
  const dirty = () =>
    vscode.workspace.textDocuments.some(
      (doc) =>
        doc.isDirty && doc.uri.scheme === "file" && paths.has(key(doc.uri)),
    );
  if (dirty()) {
    await ui.showWarningMessage(
      "Save the selected patches before comparing them.",
    );
    return;
  }
  const load = async (uri: vscode.Uri) => {
    const stat = await vscode.workspace.fs.stat(uri);
    if ((stat.type & vscode.FileType.File) === 0) throw new Error("Not a file");
    if (stat.size > maxPatchBytes) return null;
    return vscode.workspace.fs.readFile(uri);
  };
  let buffers;
  try {
    buffers = await Promise.all(files.map(load));
  } catch {
    await ui.showErrorMessage(
      "A selected patch could not be read. Check the files and try again.",
    );
    return;
  }
  let view;
  try {
    view = patchChoices(
      buffers.map((bytes, i) => {
        if (!bytes) throw new Error("Choose patches up to 512 KiB each.");
        return {
          name: path.basename(files[i].fsPath),
          content: decodePatch(bytes),
        };
      }),
    );
  } catch (e) {
    await ui.showWarningMessage(
      e instanceof Error ? e.message : "The patches could not be compared.",
    );
    return;
  }
  const picked = await ui.showQuickPick(view.items, {
    title: view.title,
    placeHolder: view.placeHolder,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked) return;
  try {
    // The ranked snapshot can go stale while the user is choosing.
    const now = await Promise.all(files.map(load));
    if (
      dirty() ||
      now.some((bytes, i) => {
        const original = buffers[i];
        return !bytes || !original || !Buffer.from(original).equals(bytes);
      })
    ) {
      await ui.showWarningMessage(
        "A patch changed. Compare the files again to refresh the ranking.",
      );
      return;
    }
    const selected = files[view.selected];
    if (picked.index === view.selected) {
      await ui.showTextDocument(selected, { preview: true });
    } else {
      await vscode.commands.executeCommand(
        "vscode.diff",
        selected,
        files[picked.index],
        "BVC · Patch " + (view.selected + 1) + " ↔ " + (picked.index + 1),
        { preview: true },
      );
    }
  } catch {
    await ui.showErrorMessage(
      "Could not open the selected patches. Check the files and try again.",
    );
  }
}
