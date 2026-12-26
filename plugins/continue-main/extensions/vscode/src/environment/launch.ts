import { normalizeEnvironmentClientPermissionMode } from "../runtime/prompts";
import type { EnvironmentOpenRequest } from "../runtime/protocol";
import type { EnvironmentLocation } from "./paths";

const REPOSITORY = "https://github.com/Alishahryar1/free-claude-code.git";

interface Launch {
  runId: string;
  cwd: string;
  upstreamRoot: string;
  projectStateRoot?: string;
}

export type PtyLaunch = Launch & {
  role: "task" | "server";
  operation: "install" | "update" | "clone" | "server";
  title: string;
  command: string;
  shell: string;
  args: string[];
};

export type ClientLaunch = Launch & {
  role: "client";
  command: string;
};

// Fixed commands only. Paths, credentials and model names are never shell source.
function script(
  action: "clone" | "update" | "install" | "server",
  windows: boolean,
) {
  if (windows) {
    const check = "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";
    const lines = ["$ErrorActionPreference = 'Stop'"];
    if (action === "server") lines.push("fcc-server", "exit $LASTEXITCODE");
    if (action === "clone")
      lines.push(
        "git clone " + REPOSITORY + " $env:XYNAPSE_ENVIRONMENT_UPSTREAM",
        "exit $LASTEXITCODE",
      );
    if (action === "update")
      lines.push(
        "git pull --ff-only",
        check,
        "if (Get-Command uv -ErrorAction SilentlyContinue) { uv tool install --force git+" +
          REPOSITORY +
          "; exit $LASTEXITCODE }",
      );
    if (action === "install")
      lines.push(
        "if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { irm https://astral.sh/uv/install.ps1 | iex }",
        "uv python install 3.14",
        check,
        "$toolPython = Join-Path $env:UV_TOOL_DIR 'free-claude-code\\Scripts\\python.exe'",
        "$hasCommands = (Get-Command fcc-server -ErrorAction SilentlyContinue) -and (Get-Command fcc-claude -ErrorAction SilentlyContinue)",
        "$hasPackage = $false",
        "if (Test-Path -LiteralPath $toolPython) { & $toolPython -c 'import cli.entrypoints'; $hasPackage = ($LASTEXITCODE -eq 0) }",
        "if ($hasCommands -and $hasPackage) { Write-Output 'Environment runtime already installed.' } else { uv tool install --force git+" +
          REPOSITORY +
          "; exit $LASTEXITCODE }",
      );
    return lines.join("; ");
  }

  switch (action) {
    case "server":
      return "exec fcc-server";
    case "clone":
      return (
        "exec git clone " + REPOSITORY + ' "$XYNAPSE_ENVIRONMENT_UPSTREAM"'
      );
    case "update":
      return (
        "set -e; git pull --ff-only; command -v uv >/dev/null 2>&1 && uv tool install --force git+" +
        REPOSITORY
      );
    case "install":
      return [
        "set -e",
        "command -v uv >/dev/null 2>&1 || curl -LsSf https://astral.sh/uv/install.sh | sh",
        "uv python install 3.14",
        "if command -v fcc-server >/dev/null 2>&1 && command -v fcc-claude >/dev/null 2>&1 && \"$UV_TOOL_DIR/free-claude-code/bin/python\" -c 'import cli.entrypoints' >/dev/null 2>&1; then echo 'Environment runtime already installed.'; else uv tool install --force git+" +
          REPOSITORY +
          "; fi",
      ].join("; ");
  }
}

export function planPty(
  action: "install" | "update" | "server",
  location: EnvironmentLocation,
  runId: string,
  platform: NodeJS.Platform = process.platform,
): PtyLaunch {
  const operation = action === "update" && !location.exists ? "clone" : action;
  const windows = platform === "win32";
  const command = script(operation, windows);
  const title = {
    clone: "Install upstream Environment checkout",
    update: "Update upstream Environment checkout",
    install: "Install or update upstream Environment runtime",
    server: "Start upstream proxy server",
  }[operation];
  return {
    role: operation === "server" ? "server" : "task",
    operation,
    cwd:
      operation === "clone"
        ? location.parent
        : operation === "install" && !location.exists
        ? process.cwd()
        : location.root,
    upstreamRoot: location.root,
    projectStateRoot: location.paths.projectStateRoot,
    runId,
    title,
    command,
    shell: windows ? "powershell.exe" : "/bin/sh",
    args: windows
      ? ["-NoLogo", "-NoProfile", "-Command", command]
      : ["-c", command],
  };
}

export function planClient(
  location: EnvironmentLocation & { cwd: string },
  request: EnvironmentOpenRequest,
  runId: string,
): ClientLaunch {
  const mode = normalizeEnvironmentClientPermissionMode(request);
  return {
    role: "client",
    cwd: location.cwd,
    upstreamRoot: location.root,
    projectStateRoot: location.paths.projectStateRoot,
    runId,
    command: "fcc-claude --permission-mode '" + mode + "'",
  };
}
