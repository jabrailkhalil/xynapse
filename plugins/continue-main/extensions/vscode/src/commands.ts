/* eslint-disable @typescript-eslint/naming-convention */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { ContextMenuConfig, ILLM, ModelInstaller } from "core";
import { CompletionProvider } from "core/autocomplete/CompletionProvider";
import { ConfigHandler } from "core/config/ConfigHandler";
import { EXTENSION_NAME } from "core/control-plane/env";
import { Core } from "core/core";
import { walkDirAsync } from "core/indexing/walkDir";
import { isModelInstaller } from "core/llm";
import { NextEditLoggingService } from "core/nextEdit/NextEditLoggingService";
import { startLocalLemonade } from "core/util/lemonadeHelper";
import { startLocalOllama } from "core/util/ollamaHelper";
import {
  getConfigJsonPath,
  getConfigYamlPath,
  getXynapseGlobalPath,
  setConfigFilePermissions,
} from "core/util/paths";
import { Telemetry } from "core/util/posthog";
import { PublicError } from "core/util/publicError";
import * as vscode from "vscode";
import * as YAML from "yaml";

import { convertJsonToYamlConfig } from "../../../packages/config-yaml/dist";

import {
  getAutocompleteStatusBarDescription,
  getAutocompleteStatusBarTitle,
  getNextEditMenuItems,
  getStatusBarStatus,
  getStatusBarStatusFromQuickPickItemLabel,
  handleNextEditToggle,
  isNextEditToggleLabel,
  quickPickStatusText,
  setupStatusBar,
  StatusBarStatus,
} from "./autocomplete/statusBar";
import { XynapseConsoleWebviewViewProvider } from "./XynapseConsoleWebviewViewProvider";
import { XynapseGUIWebviewViewProvider } from "./XynapseGUIWebviewViewProvider";
import { processDiff } from "./diff/processDiff";
import { openLocalConfigFile } from "./openLocalConfigFile";
import { compareBvcPatches } from "./patches/compareBvcPatches";
import { VerticalDiffManager } from "./diff/vertical/manager";
import EditDecorationManager from "./quickEdit/EditDecorationManager";
import { QuickEdit, QuickEditShowParams } from "./quickEdit/QuickEditQuickPick";
import {
  addCodeToContextFromRange,
  addEntireFileToContext,
  addHighlightedCodeToContext,
} from "./util/addCode";
import { Battery } from "./util/battery";
import { planResolvedRuntimeModel } from "./runtimeModel";
import { getMetaKeyLabel } from "./util/util";
import { openEditorAndRevealRange } from "./util/vscode";
import { VsCodeIde } from "./VsCodeIde";

import {
  type RuntimePromptRequest,
  type RuntimeDoctorRequest,
  type RuntimePermissionMode,
  type RuntimeRunPlan,
  type CoreConversationTurn,
  type RuntimeCheckpointRestoreRequest,
  type RuntimeCheckpointRestoreResult,
  type LabHistoryRequest,
  type LabHistoryResponse,
  type LabArtifactRequest,
  sendLabRunEvent,
} from "./runtime/protocol";
import {
  getRuntimePermissionMode,
  getLabAllowedTools,
  buildWorkspaceAwareLabPrompt,
  isCoreRuntimeRequest,
  trimConversationText,
} from "./runtime/prompts";
import {
  persistLabArtifacts,
  isSameOrInsidePath,
  listXynapseLabHistory,
  resolveXynapseLabArtifactPath,
} from "./runtime/labStorage";
import { observeRuntimeProcess } from "./runtime/processOutput";
import { createRuntimeCommands, type PaletteRun } from "./runtime/paletteCommands";
import { stopRuntimeProcess } from "./runtime/paletteOutput";
import { findRuntimeExecutable } from "./runtime/executable";
import {
  createLabRunId,
  runtimeCompletion,
  stopRuntimeLaunch,
} from "./runtime/runLifecycle";
import {
  cleanRuntimeOutputForChat,
  recoverToolOnlyConversationTurn,
  providerEnvSummary,
} from "./runtime/output";
import { applyRuntimePathFixes } from "./environment/paths";
import { createEnvironmentCommand } from "./environment/host";

let fullScreenPanel: vscode.WebviewPanel | undefined;
let isMovingFullScreenPanelToNewWindow = false;
const labProcesses = new Map<string, ReturnType<typeof spawn>>();

const XYNAPSE_PROFILE_FILES = [
  "config.yaml",
  "config.yml",
  "config.json",
  "account.json",
  "profile.json",
  "environment.env",
] as const;

type XynapseProfileFileName = (typeof XYNAPSE_PROFILE_FILES)[number];

type XynapseProfileBackupPayload = {
  files?: Partial<Record<XynapseProfileFileName, string | object>>;
  configYaml?: string;
  configJson?: string | object;
  accountJson?: string | object;
  profileJson?: string | object;
};

function createProfileImportBackup(targetDir: string): string | undefined {
  if (!fs.existsSync(targetDir)) {
    return undefined;
  }

  const backupPath = path.join(
    path.dirname(targetDir),
    `${path.basename(targetDir)}.backup-before-import-${new Date()
      .toISOString()
      .replace(/[:.]/g, "-")}`,
  );
  fs.cpSync(targetDir, backupPath, { recursive: true });
  return backupPath;
}

function writeImportedProfileFile(
  targetDir: string,
  fileName: XynapseProfileFileName,
  contents: string | object,
) {
  const outputName = fileName === "config.yml" ? "config.yaml" : fileName;
  const serialized =
    typeof contents === "string" ? contents : JSON.stringify(contents, null, 2);
  const outputPath = path.join(targetDir, outputName);

  fs.writeFileSync(outputPath, serialized);
  if (
    outputName === "config.yaml" ||
    outputName === "config.json" ||
    outputName === "environment.env"
  ) {
    setConfigFilePermissions(outputPath);
  }
}

function copyProfileFolder(sourceDir: string, targetDir: string): string[] {
  const copied: string[] = [];

  for (const fileName of XYNAPSE_PROFILE_FILES) {
    const sourcePath = path.join(sourceDir, fileName);
    if (!fs.existsSync(sourcePath)) {
      continue;
    }

    const outputName = fileName === "config.yml" ? "config.yaml" : fileName;
    const targetPath = path.join(targetDir, outputName);
    fs.copyFileSync(sourcePath, targetPath);
    if (
      outputName === "config.yaml" ||
      outputName === "config.json" ||
      outputName === "environment.env"
    ) {
      setConfigFilePermissions(targetPath);
    }
    copied.push(outputName);
  }

  return [...new Set(copied)];
}

function parseProfileBackupPayload(raw: string): XynapseProfileBackupPayload {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Selected backup is empty.");
  }

  const parsed =
    trimmed.startsWith("{") || trimmed.startsWith("[")
      ? JSON.parse(trimmed)
      : YAML.parse(trimmed);

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Selected backup does not contain a profile object.");
  }

  return parsed as XynapseProfileBackupPayload;
}

function applyProfileBackupPayload(
  payload: XynapseProfileBackupPayload,
  targetDir: string,
): string[] {
  const written: string[] = [];

  if (payload.files && typeof payload.files === "object") {
    for (const [fileName, contents] of Object.entries(payload.files)) {
      if (
        !XYNAPSE_PROFILE_FILES.includes(fileName as XynapseProfileFileName) ||
        contents === undefined
      ) {
        continue;
      }
      writeImportedProfileFile(
        targetDir,
        fileName as XynapseProfileFileName,
        contents,
      );
      written.push(fileName === "config.yml" ? "config.yaml" : fileName);
    }
  }

  if (payload.configYaml !== undefined) {
    writeImportedProfileFile(targetDir, "config.yaml", payload.configYaml);
    written.push("config.yaml");
  }
  if (payload.configJson !== undefined) {
    writeImportedProfileFile(targetDir, "config.json", payload.configJson);
    written.push("config.json");
  }
  if (payload.accountJson !== undefined) {
    writeImportedProfileFile(targetDir, "account.json", payload.accountJson);
    written.push("account.json");
  }
  if (payload.profileJson !== undefined) {
    writeImportedProfileFile(targetDir, "profile.json", payload.profileJson);
    written.push("profile.json");
  }

  return [...new Set(written)];
}

async function readProfileBackupFile(
  filePath: string,
  ide: VsCodeIde,
): Promise<string> {
  const raw = fs.readFileSync(filePath);
  const text = raw.toString("utf8");
  const ext = path.extname(filePath).toLowerCase();

  if (ext !== ".enc") {
    return text;
  }

  const trimmed = text.trim();

  if (trimmed.startsWith("{") || trimmed.startsWith("name:")) {
    return text;
  }

  try {
    return await ide.secretStorage.decrypt(filePath);
  } catch (error) {
    throw new Error(
      `Could not decode encrypted backup. The file may belong to another encryption format or machine. ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function importXynapseProfileSource(
  sourcePath: string,
  targetDir: string,
  ide: VsCodeIde,
): Promise<string[]> {
  const sourceStat = fs.statSync(sourcePath);

  if (sourceStat.isDirectory()) {
    return copyProfileFolder(sourcePath, targetDir);
  }

  const ext = path.extname(sourcePath).toLowerCase();
  const baseName = path.basename(sourcePath).toLowerCase();

  if (baseName === "config.yaml" || baseName === "config.yml") {
    fs.copyFileSync(sourcePath, getConfigYamlPath("vscode"));
    setConfigFilePermissions(getConfigYamlPath("vscode"));
    return ["config.yaml"];
  }
  if (baseName === "config.json") {
    fs.copyFileSync(sourcePath, getConfigJsonPath());
    setConfigFilePermissions(getConfigJsonPath());
    return ["config.json"];
  }
  if (
    baseName === "account.json" ||
    baseName === "profile.json" ||
    baseName === "environment.env" ||
    ext === ".env"
  ) {
    const outputName = ext === ".env" ? "environment.env" : baseName;
    const targetPath = path.join(targetDir, outputName);
    fs.copyFileSync(sourcePath, targetPath);
    if (outputName === "environment.env") {
      setConfigFilePermissions(targetPath);
    }
    return [outputName];
  }

  const raw = await readProfileBackupFile(sourcePath, ide);

  if (ext === ".yaml" || ext === ".yml") {
    const parsed = YAML.parse(raw);
    if (parsed?.models || parsed?.version || parsed?.schema) {
      fs.writeFileSync(getConfigYamlPath("vscode"), raw);
      setConfigFilePermissions(getConfigYamlPath("vscode"));
      return ["config.yaml"];
    }
  }

  return applyProfileBackupPayload(parseProfileBackupPayload(raw), targetDir);
}

async function importXynapseProfileBackup(
  ide: VsCodeIde,
  configHandler: ConfigHandler,
) {
  const desktopPath = path.join(
    process.env.USERPROFILE ?? process.env.HOME ?? "",
    "Desktop",
  );
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: true,
    defaultUri: fs.existsSync(desktopPath)
      ? vscode.Uri.file(desktopPath)
      : undefined,
    openLabel: "Import Xynapse profile/config",
  });

  if (!selected?.length) {
    return;
  }

  const targetDir = getXynapseGlobalPath();
  fs.mkdirSync(targetDir, { recursive: true });
  const backupPath = createProfileImportBackup(targetDir);

  let importedFiles: string[] = [];
  for (const source of selected) {
    importedFiles.push(
      ...(await importXynapseProfileSource(source.fsPath, targetDir, ide)),
    );
  }
  importedFiles = [...new Set(importedFiles)];

  if (importedFiles.length === 0) {
    throw new Error(
      "No Xynapse profile/config files were found in the selected source.",
    );
  }

  await configHandler.reloadConfig("Imported Xynapse profile/config");

  const backupMessage = backupPath ? ` Backup: ${backupPath}` : "";
  void vscode.window.showInformationMessage(
    `Imported Xynapse profile/config: ${importedFiles.join(", ")}.${backupMessage}`,
  );
}

function getFullScreenTab() {
  const tabs = vscode.window.tabGroups.all.flatMap((tabGroup) => tabGroup.tabs);
  return tabs.find((tab) =>
    (tab.input as any)?.viewType?.endsWith("xynapse.xynapseGUIView"),
  );
}

type TelemetryCaptureParams = Parameters<typeof Telemetry.capture>;

/**
 * Helper method to add the `isCommandEvent` to all telemetry captures
 */
function captureCommandTelemetry(
  commandName: TelemetryCaptureParams[0],
  properties: TelemetryCaptureParams[1] = {},
) {
  Telemetry.capture(commandName, { isCommandEvent: true, ...properties });
}

function focusGUI() {
  const fullScreenTab = getFullScreenTab();
  if (fullScreenTab) {
    // focus fullscreen
    fullScreenPanel?.reveal();
  } else {
    // focus sidebar
    vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
    // vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar");
  }
}

function hideGUI() {
  const fullScreenTab = getFullScreenTab();
  if (fullScreenTab) {
    // focus fullscreen
    fullScreenPanel?.dispose();
  } else {
    // focus sidebar
    vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
    // vscode.commands.executeCommand("workbench.action.toggleAuxiliaryBar");
  }
}

function waitForSidebarReady(
  sidebar: XynapseGUIWebviewViewProvider,
  timeout: number,
  interval: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const startTime = Date.now();

    const checkReadyState = () => {
      if (sidebar.isReady) {
        resolve(true);
      } else if (Date.now() - startTime >= timeout) {
        resolve(false); // Timed out
      } else {
        setTimeout(checkReadyState, interval);
      }
    };

    checkReadyState();
  });
}

function getRequestedWorkspaceDir(
  request:
    | RuntimePromptRequest
    | RuntimeDoctorRequest
    | { workspaceDir?: string },
) {
  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
  const requested =
    request && typeof request === "object" && "workspaceDir" in request
      ? request.workspaceDir?.trim()
      : undefined;

  if (requested) {
    let requestedPath = requested;
    if (/^file:/i.test(requested)) {
      try {
        requestedPath = vscode.Uri.parse(requested).fsPath;
      } catch (_error) {
        requestedPath = requested;
      }
    }
    const resolved = path.resolve(requestedPath);
    const matchingFolder = workspaceFolders.find((folder) =>
      isSameOrInsidePath(folder.uri.fsPath, resolved),
    );
    if (matchingFolder) {
      return matchingFolder.uri.fsPath;
    }
  }

  const activeEditorUri = vscode.window.activeTextEditor?.document.uri;
  if (activeEditorUri?.scheme === "file") {
    const activeWorkspace =
      vscode.workspace.getWorkspaceFolder(activeEditorUri);
    if (activeWorkspace) {
      return activeWorkspace.uri.fsPath;
    }
  }

  return workspaceFolders[0]?.uri.fsPath;
}

function ensureXynapseRuntimeState(
  cwd: string,
  options: { title: string; model?: string; route?: string },
) {
  const stateDir = path.join(cwd, ".xynapse");
  const runtimeDir = path.join(stateDir, "runtime");
  const homeDir = path.join(stateDir, "home");
  const configDir = path.join(runtimeDir, "config");
  const cacheDir = path.join(runtimeDir, "cache");
  const xdgConfigDir = path.join(homeDir, ".config");

  for (const dir of [
    stateDir,
    runtimeDir,
    homeDir,
    configDir,
    cacheDir,
    xdgConfigDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(
    path.join(runtimeDir, "last-run.json"),
    JSON.stringify(
      {
        cwd,
        title: options.title,
        model: options.model,
        route: options.route,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf8",
  );

  return { stateDir, runtimeDir, homeDir, configDir, cacheDir, xdgConfigDir };
}

function runtimePromptFileRelPath(runId: string) {
  return [
    ".xynapse",
    "runtime",
    "prompts",
    `${safeRuntimeSessionId(runId) ?? "prompt"}.md`,
  ].join("/");
}

function writeRuntimePromptFile(cwd: string, runId: string, prompt: string) {
  const relPath = runtimePromptFileRelPath(runId);
  const absPath = path.join(cwd, ...relPath.split("/"));
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, prompt, "utf8");
  return relPath;
}

function buildRuntimePromptFileBootstrap(promptRelPath: string) {
  return [
    "The full task prompt is stored as UTF-8 text in this workspace file:",
    promptRelPath,
    "",
    "First call read_file for that exact relative path.",
    "Then follow the file contents exactly as the user's task and conversation context.",
    "Do not answer this bootstrap text directly.",
  ].join("\n");
}

function safeRuntimeSessionId(sessionId?: string) {
  const safe = sessionId?.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
  return safe || undefined;
}

function coreConversationPath(cwd: string, sessionId?: string) {
  const safeSessionId = safeRuntimeSessionId(sessionId);
  if (!safeSessionId) {
    return undefined;
  }
  return path.join(
    cwd,
    ".xynapse",
    "sessions",
    safeSessionId,
    "core-conversation.json",
  );
}

function runtimeSessionsDir(cwd: string) {
  return path.join(cwd, ".xynapse", "sessions");
}

function runtimeCheckpointsDir(cwd: string) {
  return path.join(cwd, ".xynapse", "checkpoints");
}

function removeEmptyDirsUpTo(dir: string, stopDir: string) {
  let current = path.resolve(dir);
  const stop = path.resolve(stopDir);

  while (isSameOrInsidePath(stop, current) && current !== stop) {
    try {
      if (fs.existsSync(current) && fs.readdirSync(current).length === 0) {
        fs.rmdirSync(current);
        current = path.dirname(current);
        continue;
      }
    } catch {
      // Cleanup is best-effort only.
    }
    break;
  }
}

function deleteXynapseRuntimeSession(cwd: string, sessionId?: string) {
  const safeSessionId = safeRuntimeSessionId(sessionId);
  if (!safeSessionId) {
    return;
  }

  try {
    const sessionsDir = runtimeSessionsDir(cwd);
    fs.rmSync(path.join(sessionsDir, safeSessionId), {
      recursive: true,
      force: true,
    });
    fs.rmSync(path.join(runtimeCheckpointsDir(cwd), safeSessionId), {
      recursive: true,
      force: true,
    });

    if (fs.existsSync(sessionsDir)) {
      const removeRuntimeTranscripts = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.join(dir, entry.name);
          if (!isSameOrInsidePath(sessionsDir, abs)) {
            continue;
          }
          if (entry.isDirectory()) {
            removeRuntimeTranscripts(abs);
            removeEmptyDirsUpTo(abs, sessionsDir);
            continue;
          }
          if (entry.isFile() && entry.name === `${safeSessionId}.jsonl`) {
            fs.rmSync(abs, { force: true });
            removeEmptyDirsUpTo(path.dirname(abs), sessionsDir);
          }
        }
      };
      removeRuntimeTranscripts(sessionsDir);
    }
  } catch {
    // Runtime memory cleanup should never break chat deletion.
  }
}

function clearXynapseRuntimeSessions(cwd: string) {
  try {
    fs.rmSync(runtimeSessionsDir(cwd), { recursive: true, force: true });
    fs.rmSync(runtimeCheckpointsDir(cwd), { recursive: true, force: true });
    fs.rmSync(path.join(cwd, ".xynapse", "runtime", "core-conversation.json"), {
      force: true,
    });
  } catch {
    // Runtime memory cleanup should never break chat deletion.
  }
}

const RUNTIME_CHECKPOINT_EXCLUDED_DIRS = new Set([
  ".git",
  ".xynapse",
  "node_modules",
  ".venv",
  "venv",
  "dist",
  "build",
  "out",
  ".next",
  ".cache",
  "coverage",
  "target",
]);
const RUNTIME_CHECKPOINT_MAX_FILE_BYTES = 5 * 1024 * 1024;
const RUNTIME_CHECKPOINT_MAX_FILES = 1500;

type RuntimeCheckpointFile = {
  rel: string;
  size: number;
};

type RuntimeCheckpointManifest = {
  version: 1;
  cwd: string;
  sessionId: string;
  runId: string;
  createdAt: string;
  files: RuntimeCheckpointFile[];
  skipped: string[];
};

function runtimeCheckpointDir(cwd: string, sessionId?: string, runId?: string) {
  const safeSessionId = safeRuntimeSessionId(sessionId);
  const safeRunId = safeRuntimeSessionId(runId);
  if (!safeSessionId || !safeRunId) {
    return undefined;
  }
  return path.join(cwd, ".xynapse", "checkpoints", safeSessionId, safeRunId);
}

function shouldSkipCheckpointDir(dirname: string) {
  return RUNTIME_CHECKPOINT_EXCLUDED_DIRS.has(dirname);
}

function normalizeCheckpointRelPath(absPath: string, cwd: string) {
  return path.relative(cwd, absPath).replace(/\\/g, "/");
}

function collectCheckpointFiles(cwd: string) {
  const files: RuntimeCheckpointFile[] = [];
  const skipped: string[] = [];

  const visit = (dir: string) => {
    if (files.length >= RUNTIME_CHECKPOINT_MAX_FILES) {
      return;
    }

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = normalizeCheckpointRelPath(abs, cwd);

      if (entry.isDirectory()) {
        if (!shouldSkipCheckpointDir(entry.name)) {
          visit(abs);
        }
        continue;
      }

      if (!entry.isFile()) {
        skipped.push(rel);
        continue;
      }

      const stat = fs.statSync(abs);
      if (stat.size > RUNTIME_CHECKPOINT_MAX_FILE_BYTES) {
        skipped.push(rel);
        continue;
      }

      files.push({ rel, size: stat.size });
      if (files.length >= RUNTIME_CHECKPOINT_MAX_FILES) {
        skipped.push("[file limit reached]");
        return;
      }
    }
  };

  visit(cwd);
  return { files, skipped };
}

function checkpointFilePath(checkpointDir: string, rel: string) {
  return path.join(checkpointDir, "files", ...rel.split("/"));
}

function createXynapseRuntimeCheckpoint(
  cwd: string,
  sessionId: string | undefined,
  runId: string,
) {
  const checkpointDir = runtimeCheckpointDir(cwd, sessionId, runId);
  if (!checkpointDir) {
    return;
  }

  const manifestPath = path.join(checkpointDir, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    return;
  }

  const { files, skipped } = collectCheckpointFiles(cwd);
  fs.rmSync(checkpointDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(checkpointDir, "files"), { recursive: true });

  for (const file of files) {
    const source = path.resolve(cwd, file.rel);
    const target = checkpointFilePath(checkpointDir, file.rel);
    if (!isSameOrInsidePath(cwd, source)) {
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }

  const manifest: RuntimeCheckpointManifest = {
    version: 1,
    cwd,
    sessionId: safeRuntimeSessionId(sessionId) ?? "",
    runId,
    createdAt: new Date().toISOString(),
    files,
    skipped,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
}

function removeEmptyCheckpointDirs(dir: string, cwd: string) {
  const isRoot = path.resolve(dir) === path.resolve(cwd);

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory() && !shouldSkipCheckpointDir(entry.name)) {
      removeEmptyCheckpointDirs(abs, cwd);
    }
  }

  if (
    !isRoot &&
    fs.readdirSync(dir).length === 0 &&
    isSameOrInsidePath(cwd, dir)
  ) {
    fs.rmdirSync(dir);
  }
}

function restoreXynapseRuntimeCheckpoint(
  cwd: string,
  sessionId: string | undefined,
  runId: string | undefined,
) {
  const checkpointDir = runtimeCheckpointDir(cwd, sessionId, runId);
  if (!checkpointDir) {
    throw new Error("Missing checkpoint id.");
  }

  const manifestPath = path.join(checkpointDir, "manifest.json");
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, "utf8"),
  ) as RuntimeCheckpointManifest;
  const snapshotFiles = new Set(manifest.files.map((file) => file.rel));
  const currentFiles = collectCheckpointFiles(cwd).files;

  for (const current of currentFiles) {
    if (!snapshotFiles.has(current.rel)) {
      const abs = path.resolve(cwd, current.rel);
      if (isSameOrInsidePath(cwd, abs)) {
        fs.rmSync(abs, { force: true });
      }
    }
  }

  for (const file of manifest.files) {
    const source = checkpointFilePath(checkpointDir, file.rel);
    const target = path.resolve(cwd, file.rel);
    if (!fs.existsSync(source) || !isSameOrInsidePath(cwd, target)) {
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }

  removeEmptyCheckpointDirs(cwd, cwd);
}

async function confirmAndRestoreRuntimeCheckpoint(
  cwd: string,
  request?: RuntimeCheckpointRestoreRequest,
): Promise<RuntimeCheckpointRestoreResult> {
  const checkpointDir = runtimeCheckpointDir(
    cwd,
    request?.sessionId,
    request?.runId,
  );
  const manifestPath = checkpointDir
    ? path.join(checkpointDir, "manifest.json")
    : undefined;

  if (!manifestPath || !fs.existsSync(manifestPath)) {
    const selection = await vscode.window.showWarningMessage(
      "No code checkpoint was found for that earlier message. Continue the chat branch without rolling files back?",
      { modal: true },
      "Continue chat only",
      "Cancel",
    );
    return selection === "Continue chat only"
      ? { action: "continue", message: "No checkpoint found." }
      : { action: "cancel", message: "User cancelled checkpoint restore." };
  }

  const selection = await vscode.window.showWarningMessage(
    "Roll workspace files back to the state before that earlier message, then continue the chat from there?",
    { modal: true },
    "Rollback code and continue",
    "Continue chat only",
    "Cancel",
  );

  if (selection === "Cancel" || !selection) {
    return { action: "cancel", message: "User cancelled checkpoint restore." };
  }

  if (selection === "Continue chat only") {
    return { action: "continue" };
  }

  restoreXynapseRuntimeCheckpoint(cwd, request?.sessionId, request?.runId);
  void vscode.window.showInformationMessage(
    "Workspace rolled back to the selected chat point.",
  );
  return { action: "restored" };
}

function readXynapseCoreConversation(
  cwd: string,
  sessionId?: string,
): CoreConversationTurn[] {
  const conversationPath = coreConversationPath(cwd, sessionId);
  if (!conversationPath) {
    return [];
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(conversationPath, "utf8"));
    const turns = Array.isArray(parsed) ? parsed : parsed?.turns;
    if (!Array.isArray(turns)) {
      return [];
    }
    return turns
      .filter(
        (turn): turn is CoreConversationTurn =>
          typeof turn?.user === "string" &&
          typeof turn?.assistant === "string" &&
          typeof turn?.timestamp === "string",
      )
      .map(recoverToolOnlyConversationTurn)
      .slice(-8);
  } catch {
    return [];
  }
}

function appendXynapseCoreConversationTurn(
  cwd: string,
  sessionId: string | undefined,
  turn: Omit<CoreConversationTurn, "timestamp">,
) {
  const conversationPath = coreConversationPath(cwd, sessionId);
  if (!conversationPath) {
    return;
  }

  try {
    const runtimeDir = path.dirname(conversationPath);
    fs.mkdirSync(runtimeDir, { recursive: true });
    const turns = readXynapseCoreConversation(cwd, sessionId);
    turns.push({
      ...turn,
      user: trimConversationText(turn.user, 4_000),
      assistant: trimConversationText(
        cleanRuntimeOutputForChat(turn.assistant),
      ),
      timestamp: new Date().toISOString(),
    });
    fs.writeFileSync(
      conversationPath,
      JSON.stringify({ version: 1, turns: turns.slice(-8) }, null, 2),
      "utf8",
    );
  } catch {
    // Conversation persistence is a UX feature; never fail the user task on it.
  }
}

function runNativeTask(
  sidebar: XynapseGUIWebviewViewProvider,
  executable: string,
  args: string[],
  options: {
    runId: string;
    cwd: string;
    env?: Record<string, string>;
    title: string;
    model?: string;
    route?: string;
    prompt: string;
    saveArtifacts?: boolean;
    conversation?: {
      userPrompt: string;
      permissionMode: RuntimePermissionMode;
      planMode?: boolean;
    };
    sessionId?: string;
  },
  palette?: PaletteRun,
) {
  const xynapseRuntime = ensureXynapseRuntimeState(options.cwd, options);
  const env = {
    ...process.env,
    HOME: xynapseRuntime.homeDir,
    USERPROFILE: xynapseRuntime.homeDir,
    XDG_CONFIG_HOME: xynapseRuntime.xdgConfigDir,
    XYNAPSE_HOME: xynapseRuntime.stateDir,
    XYNAPSE_RUNTIME_HOME: xynapseRuntime.runtimeDir,
    XYNAPSE_CONFIG_HOME: xynapseRuntime.configDir,
    XYNAPSE_CACHE_HOME: xynapseRuntime.cacheDir,
    ...(options.sessionId
      ? { XYNAPSE_RUNTIME_SESSION_ID: options.sessionId }
      : {}),
    CLAW_CONFIG_HOME: xynapseRuntime.configDir,
    [["CLAU", "DE_CONFIG_HOME"].join("")]: xynapseRuntime.cacheDir,
    CLAW_SKIP_GIT_DIFF: "1",
    ...options.env,
  };
  applyRuntimePathFixes(env);
  if (palette) return palette.collect(executable, args, options.cwd, env);
  sendLabRunEvent(sidebar, {
    runId: options.runId,
    kind: "start",
    stream: "system",
    title: options.title,
    cwd: options.cwd,
    model: options.model,
    command: `xynapse ${args.join(" ")}`,
    text:
      [
        `Starting ${options.title} in ${options.cwd}`,
        options.route ? `Runtime route: ${options.route}` : undefined,
        args[0] !== "doctor"
          ? `Runtime env: ${providerEnvSummary(env)}`
          : undefined,
        "Runtime state: .xynapse",
        "",
      ]
        .filter(Boolean)
        .join("\n") + "\n",
  });

  const child = spawn(executable, args, {
    cwd: options.cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  labProcesses.set(options.runId, child);
  const release = () => {
    if (labProcesses.get(options.runId) === child)
      labProcesses.delete(options.runId);
  };
  observeRuntimeProcess(
    child,
    {
      onChunk(stream, text) {
        sendLabRunEvent(sidebar, {
          runId: options.runId,
          kind: "chunk",
          stream,
          text,
        });
      },
      onError(error) {
        release();
        sendLabRunEvent(sidebar, {
          runId: options.runId,
          kind: "error",
          stream: "system",
          text: error.message + "\n",
        });
      },
      onClose(finalExitCode, outputText, issue) {
        release();
        const completion = runtimeCompletion(
          options.runId,
          finalExitCode,
          issue,
        );
        if (issue) outputText += completion.text;
        if (options.conversation) {
          appendXynapseCoreConversationTurn(options.cwd, options.sessionId, {
            user: options.conversation.userPrompt,
            assistant: outputText,
            exitCode: finalExitCode,
            model: options.model,
            permissionMode: options.conversation.permissionMode,
            planMode: options.conversation.planMode,
          });
        } else if (options.saveArtifacts !== false) {
          try {
            const artifacts = persistLabArtifacts({
              cwd: options.cwd,
              runId: options.runId,
              title: options.title,
              model: options.model,
              route: options.route,
              prompt: options.prompt,
              output: outputText,
              exitCode: finalExitCode,
              incomplete: !!issue,
            });
            const artifactMessage = artifacts.planRelPath
              ? [
                  "",
                  "Saved readable Lab report:",
                  artifacts.reportRelPath,
                  "",
                  artifacts.rejected
                    ? "Saved Core refinement plan (Lab rejected implementation):"
                    : "Saved Core improvement plan:",
                  artifacts.planRelPath,
                  "",
                  "Paste this into Xynapse Core:",
                  artifacts.corePrompt,
                  "",
                ].join("\n")
              : "\nSaved a partial Lab report at " +
                artifacts.reportRelPath +
                ". No Core plan was created.\n";
            sendLabRunEvent(sidebar, {
              runId: options.runId,
              kind: "chunk",
              stream: "system",
              text: artifactMessage,
            });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            sendLabRunEvent(sidebar, {
              runId: options.runId,
              kind: "chunk",
              stream: "stderr",
              text: `\nCould not save Lab artifacts: ${message}\n`,
            });
          }
        }
        sendLabRunEvent(sidebar, completion);
      },
    },
    args[0] === "doctor" ? "doctor" : "prompt",
  );
}

function stopRuntimeInWebview(
  sidebar: XynapseGUIWebviewViewProvider,
  request?: { runId?: string },
) {
  const runningIds = Array.from(labProcesses.keys());
  const runId = request?.runId ?? runningIds[runningIds.length - 1];
  const child = runId ? labProcesses.get(runId) : undefined;
  if (runId && !child && stopRuntimeLaunch(runId)) return;

  if (!runId || !child) {
    sendLabRunEvent(sidebar, {
      runId: runId ?? createLabRunId(),
      kind: "error",
      stream: "system",
      text: "No running Xynapse runtime process was found.\n",
    });
    return;
  }

  sendLabRunEvent(sidebar, {
    runId,
    kind: "chunk",
    stream: "system",
    text: "\nStop requested by user.\n",
  });

  stopRuntimeProcess(child);
}

function getConfiguredRuntimeModelOverride() {
  const configured = vscode.workspace
    .getConfiguration("xynapse")
    .get<string>("runtimeModel")
    ?.trim();

  if (!configured || configured.toLowerCase() === "auto") {
    return undefined;
  }

  return configured;
}

async function collectRuntimeEnv(configHandler: ConfigHandler) {
  await configHandler.isInitialized;
  const { config } = await configHandler.loadConfig();
  return config ? (planResolvedRuntimeModel(config)?.env ?? {}) : {};
}

async function getRuntimeRunPlan(
  configHandler: ConfigHandler,
  request?: RuntimePromptRequest,
): Promise<RuntimeRunPlan | undefined> {
  await configHandler.isInitialized;
  let config: unknown;
  try {
    ({ config } = await configHandler.loadConfig());
  } catch {
    throw new PublicError(
      "Could not load the active model configuration. Fix its configuration errors before starting the runtime.",
    );
  }
  if (!config)
    throw new PublicError(
      "The active model configuration is not ready. Check its errors and try again.",
    );
  return planResolvedRuntimeModel(
    config,
    typeof request === "object" ? request : {},
    getConfiguredRuntimeModelOverride(),
  );
}

async function showRuntimeNotFoundMessage() {
  const action = await vscode.window.showErrorMessage(
    "Xynapse runtime was not found. Build or bundle the runtime, or set Xynapse: Runtime Path if needed.",
    "Open Settings",
  );

  if (action === "Open Settings") {
    await vscode.commands.executeCommand(
      "workbench.action.openSettings",
      "xynapse.runtimePath",
    );
  }
}

async function resolveRuntimeExecutable(
  extensionContext: vscode.ExtensionContext,
  cwd: string,
) {
  const setting = vscode.workspace
    .getConfiguration("xynapse", vscode.Uri.file(cwd))
    .inspect<string>("runtimePath");
  const selected = findRuntimeExecutable({
    cwd,
    extensionPath: extensionContext.extensionPath,
    workspaceRoots: (vscode.workspace.workspaceFolders ?? []).map(
      (folder) => folder.uri.fsPath,
    ),
    trusted: vscode.workspace.isTrusted,
    user: setting?.globalValue,
    workspace: setting?.workspaceFolderValue ?? setting?.workspaceValue,
    environment: process.env.XYNAPSE_RUNTIME_PATH,
    searchPath: process.env.PATH,
    editorPath: process.execPath,
    development:
      extensionContext.extensionMode === vscode.ExtensionMode.Development,
  });
  if (!selected) {
    await showRuntimeNotFoundMessage();
    return undefined;
  }
  if ("missing" in selected) {
    const action = await vscode.window.showErrorMessage(
      "The configured Xynapse runtime is unavailable. Use an executable file outside untrusted workspaces.",
      "Open Settings",
    );
    if (action === "Open Settings") {
      await vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "xynapse.runtimePath",
      );
    }
    return undefined;
  }
  if (selected.confirm) {
    const choice = await vscode.window.showWarningMessage(
      "Run the workspace's Xynapse executable once?",
      {
        modal: true,
        detail:
          "This program can access the selected model credentials and your workspace. Only run it if you trust this file.\n\n" +
          selected.file,
      },
      "Run once",
    );
    if (choice !== "Run once" || !vscode.workspace.isTrusted) {
      throw new PublicError("Runtime launch cancelled.");
    }
  }
  return selected;
}

// Copy everything over from extension.ts
const getCommandsMap: (
  ide: VsCodeIde,
  extensionContext: vscode.ExtensionContext,
  sidebar: XynapseGUIWebviewViewProvider,
  consoleView: XynapseConsoleWebviewViewProvider,
  configHandler: ConfigHandler,
  verticalDiffManager: VerticalDiffManager,
  battery: Battery,
  quickEdit: QuickEdit,
  core: Core,
  editDecorationManager: EditDecorationManager,
) => { [command: string]: (...args: any) => any } = (
  ide,
  extensionContext,
  sidebar,
  consoleView,
  configHandler,
  verticalDiffManager,
  battery,
  quickEdit,
  core,
  editDecorationManager,
) => {
  const runtimeCommand = createRuntimeCommands(extensionContext, sidebar);

  /**
   * Streams an inline edit to the vertical diff manager.
   *
   * This function retrieves the configuration, determines the appropriate model title,
   * increments the FTC count, and then streams an edit to the
   * vertical diff manager.
   *
   * @param  promptName - The key for the prompt in the context menu configuration.
   * @param  fallbackPrompt - The prompt to use if the configured prompt is not available.
   * @param  [range] - Optional. The range to edit if provided.
   * @returns
   */
  async function streamInlineEdit(
    promptName: keyof ContextMenuConfig,
    fallbackPrompt: string,
    range?: vscode.Range,
  ) {
    const { config } = await configHandler.loadConfig();
    if (!config) {
      throw new Error("Config not loaded");
    }

    const llm =
      config.selectedModelByRole.edit ?? config.selectedModelByRole.chat;

    if (!llm) {
      throw new Error("No edit or chat model selected");
    }

    void sidebar.webviewProtocol.request("incrementFtc", undefined);

    await verticalDiffManager.streamEdit({
      input:
        config.experimental?.contextMenuPrompts?.[promptName] ?? fallbackPrompt,
      llm,
      range,
      rulesToInclude: config.rules,
      isApply: false,
    });
  }

  return {
    "xynapse.acceptDiff": async (newFileUri?: string, streamId?: string) => {
      captureCommandTelemetry("acceptDiff");
      void processDiff(
        "accept",
        sidebar,
        ide,
        core,
        verticalDiffManager,
        newFileUri,
        streamId,
      );
    },

    "xynapse.rejectDiff": async (newFileUri?: string, streamId?: string) => {
      captureCommandTelemetry("rejectDiff");
      void processDiff(
        "reject",
        sidebar,
        ide,
        core,
        verticalDiffManager,
        newFileUri,
        streamId,
      );
    },
    "xynapse.acceptVerticalDiffBlock": (fileUri?: string, index?: number) => {
      captureCommandTelemetry("acceptVerticalDiffBlock");
      verticalDiffManager.acceptRejectVerticalDiffBlock(true, fileUri, index);
    },
    "xynapse.rejectVerticalDiffBlock": (fileUri?: string, index?: number) => {
      captureCommandTelemetry("rejectVerticalDiffBlock");
      verticalDiffManager.acceptRejectVerticalDiffBlock(false, fileUri, index);
    },
    "xynapse.quickFix": async (
      range: vscode.Range,
      diagnosticMessage: string,
    ) => {
      captureCommandTelemetry("quickFix");

      const prompt = `Please explain the cause of this error and how to solve it: ${diagnosticMessage}`;

      addCodeToContextFromRange(range, sidebar.webviewProtocol, prompt);

      vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
    },
    // Passthrough for telemetry purposes
    "xynapse.defaultQuickAction": async (args: QuickEditShowParams) => {
      captureCommandTelemetry("defaultQuickAction");
      vscode.commands.executeCommand("xynapse.focusEdit", args);
    },
    "xynapse.customQuickActionSendToChat": async (
      prompt: string,
      range: vscode.Range,
    ) => {
      captureCommandTelemetry("customQuickActionSendToChat");

      addCodeToContextFromRange(range, sidebar.webviewProtocol, prompt);

      vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
    },
    "xynapse.customQuickActionStreamInlineEdit": async (
      prompt: string,
      range: vscode.Range,
    ) => {
      captureCommandTelemetry("customQuickActionStreamInlineEdit");

      streamInlineEdit("docstring", prompt, range);
    },
    "xynapse.codebaseForceReIndex": async () => {
      core.invoke("index/forceReIndex", undefined);
    },
    "xynapse.rebuildCodebaseIndex": async () => {
      core.invoke("index/forceReIndex", { shouldClearIndexes: true });
    },
    "xynapse.docsIndex": async () => {
      core.invoke("context/indexDocs", { reIndex: false });
    },
    "xynapse.docsReIndex": async () => {
      core.invoke("context/indexDocs", { reIndex: true });
    },
    "xynapse.focusInput": async () => {
      const isXynapseInputFocused = await sidebar.webviewProtocol.request(
        "isXynapseInputFocused",
        undefined,
        false,
      );

      // This is a temporary fix—sidebar.webviewProtocol.request is blocking
      // when the GUI hasn't yet been setup and we should instead be
      // immediately throwing an error, or returning a Result object
      focusGUI();
      if (!sidebar.isReady) {
        const isReady = await waitForSidebarReady(sidebar, 5000, 100);
        if (!isReady) {
          return;
        }
      }

      const historyLength = await sidebar.webviewProtocol.request(
        "getWebviewHistoryLength",
        undefined,
        false,
      );

      if (isXynapseInputFocused) {
        if (historyLength === 0) {
          hideGUI();
        } else {
          void sidebar.webviewProtocol?.request(
            "focusXynapseInputWithNewSession",
            undefined,
            false,
          );
        }
      } else {
        focusGUI();
        sidebar.webviewProtocol?.request(
          "focusXynapseInputWithNewSession",
          undefined,
          false,
        );
        void addHighlightedCodeToContext(sidebar.webviewProtocol);
      }
    },
    "xynapse.focusInputWithoutClear": async () => {
      const isXynapseInputFocused = await sidebar.webviewProtocol.request(
        "isXynapseInputFocused",
        undefined,
        false,
      );

      // This is a temporary fix—sidebar.webviewProtocol.request is blocking
      // when the GUI hasn't yet been setup and we should instead be
      // immediately throwing an error, or returning a Result object
      focusGUI();
      if (!sidebar.isReady) {
        const isReady = await waitForSidebarReady(sidebar, 5000, 100);
        if (!isReady) {
          return;
        }
      }

      if (isXynapseInputFocused) {
        hideGUI();
      } else {
        focusGUI();

        sidebar.webviewProtocol?.request(
          "focusXynapseInputWithoutClear",
          undefined,
        );

        void addHighlightedCodeToContext(sidebar.webviewProtocol);
      }
    },
    // QuickEditShowParams are passed from CodeLens, temp fix
    // until we update to new params specific to Edit
    "xynapse.focusEdit": async (args?: QuickEditShowParams) => {
      captureCommandTelemetry("focusEdit");
      focusGUI();
      sidebar.webviewProtocol?.request("focusEdit", undefined);
    },
    "xynapse.exitEditMode": async () => {
      captureCommandTelemetry("exitEditMode");
      editDecorationManager.clear();
      void sidebar.webviewProtocol?.request("exitEditMode", undefined);
    },
    "xynapse.generateRule": async () => {
      captureCommandTelemetry("generateRule");
      focusGUI();
      void sidebar.webviewProtocol?.request("generateRule", undefined);
    },
    "xynapse.writeCommentsForCode": async () => {
      captureCommandTelemetry("writeCommentsForCode");

      streamInlineEdit(
        "comment",
        "Write comments for this code. Do not change anything about the code itself.",
      );
    },
    "xynapse.writeDocstringForCode": async () => {
      captureCommandTelemetry("writeDocstringForCode");

      void streamInlineEdit(
        "docstring",
        "Write a docstring for this code. Do not change anything about the code itself.",
      );
    },
    "xynapse.fixCode": async () => {
      captureCommandTelemetry("fixCode");

      streamInlineEdit(
        "fix",
        "Fix this code. If it is already 100% correct, simply rewrite the code.",
      );
    },
    "xynapse.optimizeCode": async () => {
      captureCommandTelemetry("optimizeCode");
      streamInlineEdit("optimize", "Optimize this code");
    },
    "xynapse.fixGrammar": async () => {
      captureCommandTelemetry("fixGrammar");
      streamInlineEdit(
        "fixGrammar",
        "If there are any grammar or spelling mistakes in this writing, fix them. Do not make other large changes to the writing.",
      );
    },
    "xynapse.clearConsole": async () => {
      consoleView.clearLog();
    },
    "xynapse.viewLogs": async () => {
      captureCommandTelemetry("viewLogs");
      vscode.commands.executeCommand("workbench.action.toggleDevTools");
    },
    "xynapse.debugTerminal": async () => {
      captureCommandTelemetry("debugTerminal");

      const terminalContents = await ide.getTerminalContents();

      vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");

      sidebar.webviewProtocol?.request("userInput", {
        input: `I got the following error, can you please help explain how to fix it?\n\n${terminalContents.trim()}`,
      });
    },
    "xynapse.hideInlineTip": () => {
      vscode.workspace
        .getConfiguration(EXTENSION_NAME)
        .update("showInlineTip", false, vscode.ConfigurationTarget.Global);
    },

    // Commands without keyboard shortcuts
    "xynapse.addModel": () => {
      captureCommandTelemetry("addModel");

      vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
      sidebar.webviewProtocol?.request("addModel", undefined);
    },
    "xynapse.newSession": async () => {
      await vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
      sidebar.webviewProtocol?.request("newSession", undefined);
    },

    "xynapse.shareSession": async (sessionId: string | undefined) => {
      if (!sessionId) {
        sessionId = await sidebar.webviewProtocol?.request(
          "getCurrentSessionId",
          undefined,
        );
      }
      if (!sessionId) {
        void vscode.window.showErrorMessage(
          "No session ID found. Please start a new session first.",
        );
        return;
      }
      //let user select the destination folder
      const destinationFolder = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: "Select Destination Folder",
      });
      if (!destinationFolder || destinationFolder.length === 0) {
        return;
      }

      try {
        // despite core.invoke not being async, we still need to await it, because the 'history/share' command is async
        // if not awaited, then errors will not be caught.
        await core.invoke("history/share", {
          id: sessionId,
          outputDir: destinationFolder[0].fsPath,
        });
      } catch (error) {
        const errorMessage = `Failed to save session: ${error instanceof Error ? error.message : String(error)}`;
        void vscode.window.showErrorMessage(errorMessage);
      }
    },
    "xynapse.viewHistory": () => {
      vscode.commands.executeCommand("xynapse.navigateTo", "/history", true);
    },
    "xynapse.viewLabHistory": async () => {
      await vscode.commands.executeCommand("xynapse.xynapseLabView.focus");
      sidebar.webviewProtocol?.request("navigateTo", {
        path: "/history",
        toggle: true,
      });
    },
    "xynapse.focusXynapseSessionId": async (sessionId: string | undefined) => {
      if (!sessionId) {
        sessionId = await vscode.window.showInputBox({
          prompt: "Enter the Session ID",
        });
      }
      void sidebar.webviewProtocol?.request("focusXynapseSessionId", {
        sessionId,
      });
    },
    "xynapse.applyCodeFromChat": () => {
      void sidebar.webviewProtocol.request("applyCodeFromChat", undefined);
    },
    "xynapse.connectYandexCloud": async () => {
      await vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");
      await vscode.commands.executeCommand(
        "xynapse.navigateTo",
        "/config?tab=yandex-cloud",
        false,
      );
    },
    "xynapse.openConfigPage": () => {
      vscode.commands.executeCommand(
        "xynapse.navigateTo",
        "/config?tab=overview",
        false,
      );
    },
    "xynapse.openConfigFile": openLocalConfigFile,
    "xynapse.profile.import": async () => {
      await importXynapseProfileBackup(ide, configHandler);
    },
    "xynapse.openEnvironment": createEnvironmentCommand(
      extensionContext,
      configHandler,
      sidebar,
      getRequestedWorkspaceDir,
    ),
    "xynapse.compareBvcPatches": () => compareBvcPatches(),
    "xynapse.runtimeDoctor": runtimeCommand(
      "doctor",
      async (runId, signal, request?: RuntimeDoctorRequest, palette?: PaletteRun) => {
        if (labProcesses.has(runId)) return;
        const cwd = getRequestedWorkspaceDir(request);
        if (!cwd) {
          throw new PublicError(
            "Open a project folder first. Xynapse runtime needs a workspace root for diagnostics.",
          );
        }

        const executable = await resolveRuntimeExecutable(
          extensionContext,
          cwd,
        );
        if (signal.aborted) return;
        if (!executable) {
          throw new PublicError("Xynapse runtime was not found.");
        }

        const env = await collectRuntimeEnv(configHandler);
        if (signal.aborted) return;
        await runNativeTask(
          sidebar,
          executable.file,
          ["doctor", "--output-format", "json"],
          {
            runId,
            cwd,
            env,
            title: "Xynapse runtime diagnostics",
            route: `doctor runtime=${executable.source}`,
            prompt: "Run Xynapse runtime diagnostics.",
            saveArtifacts: false,
          },
          palette,
        );
      },
    ),
    "xynapse.runtimeStop": async (request?: { runId?: string }) => {
      stopRuntimeInWebview(sidebar, request);
    },
    "xynapse.listLabHistory": async (
      request?: LabHistoryRequest,
    ): Promise<LabHistoryResponse> => {
      const cwd = getRequestedWorkspaceDir(request);
      if (!cwd) {
        return {
          items: [],
          error:
            "Open a project folder first. Lab history is stored per workspace.",
        };
      }

      try {
        return { items: listXynapseLabHistory(cwd) };
      } catch (error) {
        return {
          items: [],
          error:
            error instanceof Error
              ? error.message
              : "Could not read Xynapse Lab history.",
        };
      }
    },
    "xynapse.openLabArtifact": async (
      request?: LabArtifactRequest,
    ): Promise<{ ok: boolean; error?: string }> => {
      const cwd = getRequestedWorkspaceDir(request);
      if (!cwd) {
        return { ok: false, error: "No workspace folder is open." };
      }

      const artifactPath = resolveXynapseLabArtifactPath(cwd, request?.relPath);
      if (!artifactPath) {
        return { ok: false, error: "Lab artifact was not found." };
      }

      await vscode.window.showTextDocument(vscode.Uri.file(artifactPath), {
        preview: true,
      });
      return { ok: true };
    },
    "xynapse.deleteRuntimeSession": async (request?: {
      sessionId?: string;
      workspaceDir?: string;
    }) => {
      const cwd = getRequestedWorkspaceDir(request);
      if (cwd) {
        deleteXynapseRuntimeSession(cwd, request?.sessionId);
      }
    },
    "xynapse.clearRuntimeSessions": async (request?: {
      workspaceDir?: string;
    }) => {
      const cwd = getRequestedWorkspaceDir(request);
      if (cwd) {
        clearXynapseRuntimeSessions(cwd);
      }
    },
    "xynapse.confirmAndRestoreRuntimeCheckpoint": async (
      request?: RuntimeCheckpointRestoreRequest,
    ) => {
      const cwd = getRequestedWorkspaceDir(request);
      if (!cwd) {
        return { action: "cancel", message: "No workspace folder is open." };
      }
      return await confirmAndRestoreRuntimeCheckpoint(cwd, request);
    },
    "xynapse.runtimePrompt": runtimeCommand(
      "prompt",
      async (runId, signal, request?: RuntimePromptRequest, palette?: PaletteRun) => {
        if (labProcesses.has(runId)) return;
        const isCoreRequest = isCoreRuntimeRequest(request);
        const title = isCoreRequest
          ? "Xynapse Core task"
          : "Xynapse Lab algorithm";
        const cwd = getRequestedWorkspaceDir(request);
        if (!cwd) {
          throw new PublicError("Open a project folder first.");
        }

        const permissionMode = getRuntimePermissionMode(request);
        const promptFromUi =
          typeof request === "string" ? request : request?.prompt;
        const prompt =
          promptFromUi ??
          (await vscode.window.showInputBox(
            {
              prompt:
                permissionMode === "read-only"
                  ? "Ask Xynapse to inspect the open project (read-only)"
                  : "Describe a task for Xynapse (" + permissionMode + ")",
              placeHolder: "Explain how this project starts",
            },
            palette?.token,
          ));
        if (signal.aborted) return;
        if (!prompt?.trim()) {
          if (typeof request === "object" && request?.runId)
            throw new PublicError("No runtime prompt was supplied.");
          return;
        }

        const executable = await resolveRuntimeExecutable(
          extensionContext,
          cwd,
        );
        if (signal.aborted) return;
        if (!executable) {
          throw new PublicError("Xynapse runtime was not found.");
        }

        const plan = await getRuntimeRunPlan(configHandler, request);
        if (signal.aborted) return;
        if (!plan) {
          throw new PublicError("Selected model is not compatible with Xynapse runtime yet.");
        }

        const requestSessionId =
          typeof request === "object" ? request?.sessionId : undefined;
        const runtimeSessionId = isCoreRequest
          ? requestSessionId
          : "xynapse-lab";
        const planMode = typeof request === "object" && !!request?.planMode;
        const previousDiscussion =
          typeof request === "object" ? request?.previousDiscussion : undefined;
        const runtimeRules =
          typeof request === "object" ? request?.runtimeRules : undefined;
        const allowedTools =
          typeof request === "object" ? request?.allowedTools : undefined;
        const previousTurns =
          isCoreRequest && runtimeSessionId && !previousDiscussion?.trim()
            ? readXynapseCoreConversation(cwd, runtimeSessionId)
            : [];
        const resolvedAllowedTools = getLabAllowedTools(
          permissionMode,
          allowedTools,
        );
        if (
          isCoreRequest &&
          runtimeSessionId &&
          permissionMode !== "read-only"
        ) {
          createXynapseRuntimeCheckpoint(cwd, runtimeSessionId, runId);
        }

        const runtimePrompt = buildWorkspaceAwareLabPrompt(
          prompt,
          cwd,
          permissionMode,
          planMode,
          previousTurns,
          previousDiscussion,
          runtimeRules,
        );
        const runtimePromptRelPath = writeRuntimePromptFile(
          cwd,
          runId,
          runtimePrompt,
        );

        await runNativeTask(
          sidebar,
          executable.file,
          [
            "--model",
            plan.model,
            "--permission-mode",
            permissionMode,
            ...(resolvedAllowedTools !== undefined
              ? ["--allowedTools", resolvedAllowedTools]
              : []),
            "prompt",
            buildRuntimePromptFileBootstrap(runtimePromptRelPath),
          ],
          {
            runId,
            cwd,
            env: plan.env,
            title,
            model: plan.label,
            route: `model=${plan.model} label=${plan.label} permission=${permissionMode} runtime=${executable.source}`,
            prompt,
            sessionId: runtimeSessionId,
            ...(isCoreRequest
              ? {
                  conversation: {
                    userPrompt: prompt,
                    permissionMode,
                    planMode,
                  },
                }
              : {}),
          },
          palette,
        );
      },
    ),
    "xynapse.selectFilesAsContext": async (
      firstUri: vscode.Uri,
      uris: vscode.Uri[],
    ) => {
      if (uris === undefined) {
        throw new Error("No files were selected");
      }

      vscode.commands.executeCommand("xynapse.xynapseGUIView.focus");

      for (const uri of uris) {
        // If it's a folder, add the entire folder contents recursively by using walkDir (to ignore ignored files)
        const isDirectory = await vscode.workspace.fs
          .stat(uri)
          ?.then((stat) => stat.type === vscode.FileType.Directory);
        if (isDirectory) {
          for await (const fileUri of walkDirAsync(uri.toString(), ide, {
            source: "vscode continue.selectFilesAsContext command",
          })) {
            await addEntireFileToContext(
              vscode.Uri.parse(fileUri),
              sidebar.webviewProtocol,
              ide.ideUtils,
            );
          }
        } else {
          await addEntireFileToContext(
            uri,
            sidebar.webviewProtocol,
            ide.ideUtils,
          );
        }
      }
    },
    "xynapse.logAutocompleteOutcome": (
      completionId: string,
      completionProvider: CompletionProvider,
    ) => {
      completionProvider.accept(completionId);
    },
    "xynapse.logNextEditOutcomeAccept": (
      completionId: string,
      nextEditLoggingService: NextEditLoggingService,
    ) => {
      nextEditLoggingService.accept(completionId);
    },
    "xynapse.logNextEditOutcomeReject": (
      completionId: string,
      nextEditLoggingService: NextEditLoggingService,
    ) => {
      nextEditLoggingService.reject(completionId);
    },
    "xynapse.toggleTabAutocompleteEnabled": () => {
      captureCommandTelemetry("toggleTabAutocompleteEnabled");

      const config = vscode.workspace.getConfiguration(EXTENSION_NAME);
      const enabled = config.get("enableTabAutocomplete");
      const pauseOnBattery = config.get<boolean>(
        "pauseTabAutocompleteOnBattery",
      );
      if (!pauseOnBattery || battery.isACConnected()) {
        config.update(
          "enableTabAutocomplete",
          !enabled,
          vscode.ConfigurationTarget.Global,
        );
      } else {
        if (enabled) {
          const paused = getStatusBarStatus() === StatusBarStatus.Paused;
          if (paused) {
            setupStatusBar(StatusBarStatus.Enabled);
          } else {
            config.update(
              "enableTabAutocomplete",
              false,
              vscode.ConfigurationTarget.Global,
            );
          }
        } else {
          setupStatusBar(StatusBarStatus.Paused);
          config.update(
            "enableTabAutocomplete",
            true,
            vscode.ConfigurationTarget.Global,
          );
        }
      }
    },
    "xynapse.forceAutocomplete": async () => {
      captureCommandTelemetry("forceAutocomplete");

      // 1. Explicitly hide any existing suggestion. This clears VS Code's cache for the current position.
      await vscode.commands.executeCommand("editor.action.inlineSuggest.hide");

      // 2. Now trigger a new one. VS Code has no cached suggestion, so it's forced to call our provider.
      await vscode.commands.executeCommand(
        "editor.action.inlineSuggest.trigger",
      );
    },

    "xynapse.openTabAutocompleteConfigMenu": async () => {
      captureCommandTelemetry("openTabAutocompleteConfigMenu");

      const config = vscode.workspace.getConfiguration(EXTENSION_NAME);
      const quickPick = vscode.window.createQuickPick();

      const { config: xynapseConfig } = await configHandler.loadConfig();
      const autocompleteModels = xynapseConfig?.modelsByRole.autocomplete ?? [];
      const selected =
        xynapseConfig?.selectedModelByRole?.autocomplete?.title ?? undefined;

      // Toggle between Disabled, Paused, and Enabled
      const pauseOnBattery =
        config.get<boolean>("pauseTabAutocompleteOnBattery") &&
        !battery.isACConnected();
      const currentStatus = getStatusBarStatus();

      let targetStatus: StatusBarStatus | undefined;
      if (pauseOnBattery) {
        // Cycle from Disabled -> Paused -> Enabled
        targetStatus =
          currentStatus === StatusBarStatus.Paused
            ? StatusBarStatus.Enabled
            : currentStatus === StatusBarStatus.Disabled
              ? StatusBarStatus.Paused
              : StatusBarStatus.Disabled;
      } else {
        // Toggle between Disabled and Enabled
        targetStatus =
          currentStatus === StatusBarStatus.Disabled
            ? StatusBarStatus.Enabled
            : StatusBarStatus.Disabled;
      }

      const nextEditEnabled = config.get<boolean>("enableNextEdit") ?? false;

      quickPick.items = [
        {
          label: "$(gear) Open settings",
        },
        {
          label: "$(comment) Open chat",
          description: getMetaKeyLabel() + " + L",
        },
        {
          label: "$(screen-full) Open full screen chat",
          description:
            getMetaKeyLabel() + " + K, " + getMetaKeyLabel() + " + M",
        },
        {
          label: quickPickStatusText(targetStatus),
          description:
            getMetaKeyLabel() + " + K, " + getMetaKeyLabel() + " + A",
        },
        ...getNextEditMenuItems(currentStatus, nextEditEnabled),
        {
          kind: vscode.QuickPickItemKind.Separator,
          label: "Switch model",
        },
        ...autocompleteModels.map((model) => ({
          label: getAutocompleteStatusBarTitle(selected, model),
          description: getAutocompleteStatusBarDescription(selected, model),
        })),
      ];
      quickPick.onDidAccept(() => {
        const selectedOption = quickPick.selectedItems[0].label;
        const targetStatus =
          getStatusBarStatusFromQuickPickItemLabel(selectedOption);

        if (targetStatus !== undefined) {
          setupStatusBar(targetStatus);
          config.update(
            "enableTabAutocomplete",
            targetStatus === StatusBarStatus.Enabled,
            vscode.ConfigurationTarget.Global,
          );
        } else if (isNextEditToggleLabel(selectedOption)) {
          handleNextEditToggle(selectedOption, config);
        } else if (
          autocompleteModels.some((model) => model.title === selectedOption)
        ) {
          if (core.configHandler.currentProfile?.profileDescription.id) {
            core.invoke("config/updateSelectedModel", {
              profileId:
                core.configHandler.currentProfile?.profileDescription.id,
              role: "autocomplete",
              title: selectedOption,
            });
          }
        } else if (selectedOption === "$(comment) Open chat") {
          vscode.commands.executeCommand("xynapse.focusInput");
        } else if (selectedOption === "$(screen-full) Open full screen chat") {
          vscode.commands.executeCommand("xynapse.openInNewWindow");
        } else if (selectedOption === "$(gear) Open settings") {
          vscode.commands.executeCommand(
            "xynapse.navigateTo",
            "/config?tab=overview",
          );
        }

        quickPick.dispose();
      });
      quickPick.show();
    },
    "xynapse.navigateTo": (path: string, toggle: boolean) => {
      sidebar.webviewProtocol?.request("navigateTo", { path, toggle });
      focusGUI();
    },
    "xynapse.startLocalOllama": () => {
      startLocalOllama(ide);
    },
    "xynapse.startLocalLemonade": () => {
      startLocalLemonade(ide);
    },
    "xynapse.installModel": async (
      modelName: string,
      llmProvider: ILLM | undefined,
    ) => {
      try {
        if (!isModelInstaller(llmProvider)) {
          const msg = llmProvider
            ? `LLM provider '${llmProvider.providerName}' does not support installing models`
            : "Missing LLM Provider";
          throw new Error(msg);
        }
        await installModelWithProgress(modelName, llmProvider);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        vscode.window.showErrorMessage(
          `Failed to install '${modelName}': ${message}`,
        );
      }
    },
    "xynapse.convertConfigJsonToConfigYaml": async () => {
      const configJson = fs.readFileSync(getConfigJsonPath(), "utf-8");
      const parsed = JSON.parse(configJson);
      const configYaml = convertJsonToYamlConfig(parsed);

      const configYamlPath = getConfigYamlPath();
      fs.writeFileSync(configYamlPath, YAML.stringify(configYaml));
      setConfigFilePermissions(configYamlPath);

      // Open config.yaml
      await openEditorAndRevealRange(
        vscode.Uri.file(configYamlPath),
        undefined,
        undefined,
        false,
      );

      void vscode.window
        .showInformationMessage(
          "Your config.json has been converted to the new config.yaml format. If you need to switch back to config.json, you can delete or rename config.yaml.",
          "Read the docs",
        )
        .then(async (selection) => {
          if (selection === "Read the docs") {
            await vscode.env.openExternal(
              vscode.Uri.parse("https://docs.continue.dev/yaml-migration"),
            );
          }
        });
    },
    "xynapse.enterEnterpriseLicenseKey": async () => {
      captureCommandTelemetry("enterEnterpriseLicenseKey");

      const licenseKey = await vscode.window.showInputBox({
        prompt: "Enter your enterprise license key",
        password: true,
        ignoreFocusOut: true,
        placeHolder: "License key",
      });

      if (!licenseKey) {
        return;
      }

      try {
        const isValid = core.invoke("mdm/setLicenseKey", {
          licenseKey,
        });

        if (isValid) {
          void vscode.window.showInformationMessage(
            "Enterprise license key successfully validated and saved. Reloading window.",
          );
          await new Promise((resolve) => setTimeout(resolve, 1000));
          await vscode.commands.executeCommand("workbench.action.reloadWindow");
        } else {
          void vscode.window.showErrorMessage(
            "Invalid license key. Please check your license key and try again.",
          );
        }
      } catch (error) {
        void vscode.window.showErrorMessage(
          `Failed to set enterprise license key: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    "xynapse.toggleNextEditEnabled": async () => {
      captureCommandTelemetry("toggleNextEditEnabled");

      const config = vscode.workspace.getConfiguration(EXTENSION_NAME);
      const tabAutocompleteEnabled = config.get<boolean>(
        "enableTabAutocomplete",
      );

      if (!tabAutocompleteEnabled) {
        vscode.window.showInformationMessage(
          "Please enable tab autocomplete first to use Next Edit",
        );
        return;
      }

      const nextEditEnabled = config.get<boolean>("enableNextEdit") ?? false;

      // updateNextEditState in VsCodeExtension.ts will handle the validation.
      config.update(
        "enableNextEdit",
        !nextEditEnabled,
        vscode.ConfigurationTarget.Global,
      );
    },
    "xynapse.openInNewWindow": async () => {
      focusGUI();

      const sessionId = await sidebar.webviewProtocol.request(
        "getCurrentSessionId",
        undefined,
      );
      // Check if full screen is already open by checking open tabs
      const fullScreenTab = getFullScreenTab();

      if (fullScreenTab && fullScreenPanel) {
        // Full screen open, but not focused - focus it
        fullScreenPanel.reveal();
        return;
      }

      // Clear the sidebar to prevent overwriting changes made in fullscreen
      vscode.commands.executeCommand("xynapse.newSession");

      // Full screen not open - open it
      captureCommandTelemetry("openInNewWindow");

      // Create the full screen panel
      let panel = vscode.window.createWebviewPanel(
        "xynapse.xynapseGUIView",
        "Xynapse",
        vscode.ViewColumn.One,
        {
          retainContextWhenHidden: true,
          enableScripts: true,
        },
      );
      fullScreenPanel = panel;

      // Add content to the panel
      panel.webview.html = sidebar.getSidebarContent(
        extensionContext,
        panel,
        undefined,
        undefined,
        true,
      );

      const sessionLoader = panel.onDidChangeViewState(() => {
        vscode.commands.executeCommand("xynapse.newSession");
        if (sessionId) {
          vscode.commands.executeCommand(
            "xynapse.focusXynapseSessionId",
            sessionId,
          );
        }
        panel.reveal();
        sessionLoader.dispose();
      });

      // When panel closes, reset the webview and focus
      panel.onDidDispose(
        () => {
          if (fullScreenPanel === panel) {
            fullScreenPanel = undefined;
          }
          if (!isMovingFullScreenPanelToNewWindow) {
            sidebar.resetWebviewProtocolWebview();
            vscode.commands.executeCommand("xynapse.focusInput");
          }
        },
        null,
        extensionContext.subscriptions,
      );

      isMovingFullScreenPanelToNewWindow = true;
      try {
        await vscode.commands.executeCommand(
          "workbench.action.moveEditorToNewWindow",
        );
      } catch (error) {
        console.warn("Failed to move Xynapse panel into a new window", error);
        void vscode.window.showWarningMessage(
          "Could not move Xynapse into a separate window. Keeping it open in this window.",
        );
        panel.reveal();
      } finally {
        setTimeout(() => {
          isMovingFullScreenPanelToNewWindow = false;
        }, 1500);
      }
    },
    "xynapse.forceNextEdit": async () => {
      captureCommandTelemetry("forceNextEdit");

      // This is basically the same logic as forceAutocomplete.
      // I'm writing a new command KV pair here in case we diverge in features.

      await vscode.commands.executeCommand("editor.action.inlineSuggest.hide");

      await vscode.commands.executeCommand(
        "editor.action.inlineSuggest.trigger",
      );
    },
  };
};

async function installModelWithProgress(
  modelName: string,
  modelInstaller: ModelInstaller,
) {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Installing model '${modelName}'`,
      cancellable: true,
    },
    async (windowProgress, token) => {
      let currentProgress: number = 0;
      const progressWrapper = (
        details: string,
        worked?: number,
        total?: number,
      ) => {
        let increment = 0;
        if (worked && total) {
          const progressValue = Math.round((worked / total) * 100);
          increment = progressValue - currentProgress;
          currentProgress = progressValue;
        }
        windowProgress.report({ message: details, increment });
      };
      const abortController = new AbortController();
      token.onCancellationRequested(() => {
        console.log(`Pulling ${modelName} model was cancelled`);
        abortController.abort();
      });
      await modelInstaller.installModel(
        modelName,
        abortController.signal,
        progressWrapper,
      );
    },
  );
}

export async function registerAllCommands(
  context: vscode.ExtensionContext,
  ide: VsCodeIde,
  extensionContext: vscode.ExtensionContext,
  sidebar: XynapseGUIWebviewViewProvider,
  consoleView: XynapseConsoleWebviewViewProvider,
  configHandler: ConfigHandler,
  verticalDiffManager: VerticalDiffManager,
  battery: Battery,
  quickEdit: QuickEdit,
  core: Core,
  editDecorationManager: EditDecorationManager,
) {
  const existingCommands = new Set(await vscode.commands.getCommands(true));

  for (const [command, callback] of Object.entries(
    getCommandsMap(
      ide,
      extensionContext,
      sidebar,
      consoleView,
      configHandler,
      verticalDiffManager,
      battery,
      quickEdit,
      core,
      editDecorationManager,
    ),
  )) {
    if (existingCommands.has(command)) {
      continue;
    }

    context.subscriptions.push(
      vscode.commands.registerCommand(command, callback),
    );
    existingCommands.add(command);
  }
}
