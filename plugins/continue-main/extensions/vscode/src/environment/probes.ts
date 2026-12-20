import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { promisify } from "node:util";
import {
  getEnvironmentUvToolDir,
  getWindowsCommandCandidatePaths,
} from "./paths";
import { toolEnvironment } from "./variables";

const execute = promisify(execFile);

// A status poll must not block the extension host or start a downloader.
async function probe(program: string, args: string[], signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    const { stdout } = await execute(program, args, {
      signal,
      windowsHide: true,
      encoding: "utf8",
      env: {
        ...toolEnvironment(process.env),
        UV_OFFLINE: "true",
        UV_PYTHON_DOWNLOADS: "never",
        GIT_OPTIONAL_LOCKS: "0",
      },
      timeout: 2500,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}

async function hasCommand(name: string, signal: AbortSignal) {
  if (getWindowsCommandCandidatePaths(name).length) return true;
  const checker = process.platform === "win32" ? "where.exe" : "which";
  return (await probe(checker, [name], signal)) !== undefined;
}

function toolPython() {
  const windows = process.platform === "win32";
  const secondary = windows
    ? process.env.APPDATA && path.join(process.env.APPDATA, "uv", "tools")
    : process.env.HOME &&
      path.join(process.env.HOME, ".local", "share", "uv", "tools");
  for (const root of [getEnvironmentUvToolDir(), secondary]) {
    if (!root || !path.isAbsolute(root)) continue;
    const candidate = path.join(
      root,
      "free-claude-code",
      windows ? "Scripts/python.exe" : "bin/python",
    );
    if (fs.existsSync(candidate)) return candidate;
  }
}

export async function inspectInstallation(signal: AbortSignal) {
  const python = toolPython();
  const [server, client, imported] = await Promise.all([
    hasCommand("fcc-server", signal),
    hasCommand("fcc-claude", signal),
    python
      ? probe(python, ["-I", "-c", "import cli.entrypoints"], signal)
      : undefined,
  ]);
  const clientInstalled = client && imported !== undefined;
  return { clientInstalled, fccInstalled: server && clientInstalled };
}

async function python314(uvInstalled: boolean, signal: AbortSignal) {
  const windows = process.platform === "win32";
  const [python, launcher, named] = await Promise.all([
    uvInstalled ? probe("uv", ["python", "find", "3.14"], signal) : undefined,
    windows ? probe("py", ["-3.14", "--version"], signal) : undefined,
    hasCommand(windows ? "python3.14.exe" : "python3.14", signal),
  ]);
  if (launcher !== undefined || named) return true;
  if (!python || !path.isAbsolute(python) || !fs.existsSync(python))
    return false;
  const version = await probe(python, ["--version"], signal);
  return !!version && /^Python 3\.14\b/.test(version);
}

export async function inspectEnvironment(root: string, signal: AbortSignal) {
  const [installation, upstreamCommit, status, uvInstalled] = await Promise.all(
    [
      inspectInstallation(signal),
      probe("git", ["-C", root, "rev-parse", "--short", "HEAD"], signal),
      probe("git", ["-C", root, "status", "--short"], signal),
      hasCommand("uv", signal),
    ],
  );
  return {
    ...installation,
    upstreamCommit,
    upstreamDirty: Boolean(status),
    uvInstalled,
    python314Installed: await python314(uvInstalled, signal),
  };
}
