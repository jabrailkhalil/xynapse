import { getPrimaryConfigFilePath } from "core/util/paths";
import * as vscode from "vscode";
import { getViewColumnOfFile } from "./util/vscode";

// Follow the local loader and model importer, including legacy JSON profiles.
export async function openLocalConfigFile() {
  const uri = vscode.Uri.file(getPrimaryConfigFilePath());
  await vscode.window.showTextDocument(uri, {
    viewColumn: getViewColumnOfFile(uri),
    preview: false,
  });
}
