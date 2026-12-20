import * as fs from "node:fs";

import type { ConfigHandler } from "core/config/ConfigHandler";
import * as vscode from "vscode";

import { PublicError } from "../../../../core/util/publicError";
import {
  type EnvironmentOpenRequest,
  sendEnvironmentEvent,
} from "../runtime/protocol";
import { EnvironmentAdapter } from "./adapter";
import {
  configureEnvironment,
  getEnvironmentConfigStatus,
  restoreSavedBridge,
} from "./configuration";
import { resolveEnvironmentLocation } from "./paths";
import { inspectEnvironment, inspectInstallation } from "./probes";
import type { EnvironmentPty } from "./sessions";
import { childEnvironment, terminalEnvironment } from "./variables";

interface NodePty {
  spawn(
    shell: string,
    args: string[],
    options: {
      name: string;
      rows: number;
      cols: number;
      cwd: string;
      env: NodeJS.ProcessEnv;
      useConpty: boolean;
    },
  ): EnvironmentPty;
}

// Use the native module built for this IDE's Electron, never one from a project.
function embeddedPty(): NodePty | undefined {
  for (const directory of ["node_modules.asar", "node_modules"]) {
    try {
      const loaded = require(vscode.env.appRoot +
        "/" +
        directory +
        "/node-pty") as NodePty;
      if (typeof loaded?.spawn === "function") return loaded;
    } catch {
      // Windows builds may keep the binary outside the asar archive.
    }
  }
}

function ensureDirectory(directory: string) {
  fs.mkdirSync(directory, { recursive: true });
}

export function createEnvironmentCommand(
  context: vscode.ExtensionContext,
  configHandler: ConfigHandler,
  sidebar: Parameters<typeof sendEnvironmentEvent>[0],
  workspaceDirectory: (request: EnvironmentOpenRequest) => string | undefined,
) {
  async function loadConfig() {
    await configHandler.isInitialized;
    return (await configHandler.loadConfig()).config;
  }

  const adapter = new EnvironmentAdapter({
    resolve(request) {
      if (!vscode.workspace.isTrusted) {
        throw new PublicError("Open a trusted workspace to use Environment.");
      }
      const paths = [
        context.extensionPath,
        process.cwd(),
        ...(vscode.workspace.workspaceFolders ?? []).map(
          (folder) => folder.uri.fsPath,
        ),
      ];
      return resolveEnvironmentLocation(paths, workspaceDirectory(request));
    },
    ensureDirectory,
    inspect: inspectEnvironment,
    installation: inspectInstallation,
    status: getEnvironmentConfigStatus,
    async configure(request, signal) {
      await restored;
      signal.throwIfAborted();
      return configureEnvironment(loadConfig, request, signal);
    },
    spawn(plan, managed) {
      const pty = embeddedPty();
      if (!pty) return;
      const env = childEnvironment(plan, process.env, managed);
      if (plan.role === "task") {
        for (const key of [
          "UV_TOOL_DIR",
          "UV_TOOL_BIN_DIR",
          "UV_PYTHON_INSTALL_DIR",
          "UV_CACHE_DIR",
        ]) {
          if (env[key]) ensureDirectory(env[key]);
        }
      }
      return pty.spawn(plan.shell, plan.args, {
        name: "xterm-256color",
        cols: 140,
        rows: 32,
        cwd: plan.cwd,
        env,
        useConpty: process.platform === "win32",
      });
    },
    terminal(plan, managed) {
      const env = childEnvironment(plan, process.env, managed);
      return vscode.window.createTerminal({
        name: "Environment",
        cwd: plan.cwd,
        env: terminalEnvironment(env, process.env),
        iconPath: new vscode.ThemeIcon("terminal"),
      });
    },
    emit(event) {
      sendEnvironmentEvent(sidebar, event);
    },
  });
  const restored = restoreSavedBridge(adapter.signal).catch(() => {
    if (!adapter.signal.aborted)
      console.warn("Failed to restore Xynapse Environment bridge.");
  });
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((terminal) =>
      adapter.sessions.terminalClosed(terminal),
    ),
    adapter,
  );
  return (request?: EnvironmentOpenRequest) => adapter.open(request);
}
