import * as fs from "node:fs";
import * as path from "node:path";
import { getXynapseGlobalPath } from "core/util/paths";

const ENVIRONMENT_DIR_NAME = "environment";

function isDirectory(pathValue: string | undefined) {
  if (!pathValue) {
    return false;
  }
  try {
    return fs.statSync(pathValue).isDirectory();
  } catch (_error) {
    return false;
  }
}

function getXynapsePortableDataPath() {
  const candidates = [
    process.env.VSCODE_PORTABLE,
    process.env.VSCODE_PORTABLE_DATA_PATH,
    process.execPath
      ? path.join(path.dirname(process.execPath), "data")
      : undefined,
  ];

  return candidates.find(isDirectory);
}

export function getDefaultEnvironmentHome() {
  const portableDataPath = getXynapsePortableDataPath();
  if (portableDataPath) {
    return path.join(portableDataPath, ".xynapse", ENVIRONMENT_DIR_NAME);
  }

  return path.join(getXynapseGlobalPath(), ENVIRONMENT_DIR_NAME);
}

function findDevExternalEnvironmentParent(searchPaths: string[]) {
  const visited = new Set<string>();

  for (const start of searchPaths) {
    let current = path.resolve(start);
    while (!visited.has(current)) {
      visited.add(current);
      const externalDir = path.join(current, ".external");
      if (isDirectory(externalDir)) {
        return externalDir;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        break;
      }
      current = parent;
    }
  }
}

export function resolveEnvironmentLocation(
  searchPaths: string[],
  cwd?: string,
) {
  const defaultHome = getDefaultEnvironmentHome();
  const external = getXynapsePortableDataPath()
    ? undefined
    : findDevExternalEnvironmentParent(searchPaths);
  const parent = external ?? defaultHome;
  const root = path.join(parent, external ? ENVIRONMENT_DIR_NAME : "upstream");
  const exists = fs.existsSync(root);
  const error = !exists
    ? "The upstream Environment checkout is not installed yet."
    : !fs.existsSync(path.join(root, "pyproject.toml"))
    ? "The Environment directory exists, but it is not the upstream free-claude-code project."
    : undefined;
  return {
    cwd,
    root,
    parent,
    exists,
    error,
    paths: {
      environmentHome: parent,
      environmentEnvPath: getEnvironmentManagedEnvPath(),
      projectStateRoot: cwd
        ? path.join(cwd, ".xynapse", ENVIRONMENT_DIR_NAME)
        : undefined,
    },
  };
}

export type EnvironmentLocation = ReturnType<typeof resolveEnvironmentLocation>;

export function getEnvironmentManagedEnvPath() {
  return path.join(getDefaultEnvironmentHome(), "environment.env");
}

function getRuntimePathKey(env: Record<string, string | undefined>) {
  if (process.platform !== "win32") {
    return "PATH";
  }
  return Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "Path";
}

function getEnvironmentUvHome() {
  return path.join(getDefaultEnvironmentHome(), "uv");
}

export function getEnvironmentUvToolDir() {
  return path.join(getEnvironmentUvHome(), "tools");
}

function getEnvironmentUvToolBinDir() {
  return path.join(getEnvironmentUvHome(), "bin");
}

function getEnvironmentUvPythonInstallDir() {
  return path.join(getEnvironmentUvHome(), "python");
}

function getEnvironmentUvCacheDir() {
  return path.join(getEnvironmentUvHome(), "cache");
}

function applyEnvironmentUvEnv(env: Record<string, string | undefined>) {
  env.UV_TOOL_DIR = getEnvironmentUvToolDir();
  env.UV_TOOL_BIN_DIR = getEnvironmentUvToolBinDir();
  env.UV_PYTHON_INSTALL_DIR = getEnvironmentUvPythonInstallDir();
  env.UV_CACHE_DIR = getEnvironmentUvCacheDir();
}

function getWindowsRuntimePathPrefixes() {
  if (process.platform !== "win32") {
    return [];
  }

  return [
    getEnvironmentUvToolBinDir(),
    path.join(
      getEnvironmentUvPythonInstallDir(),
      "cpython-3.14-windows-x86_64-none",
    ),
    path.join(process.env.USERPROFILE ?? "", ".local", "bin"),
    path.join(
      process.env.APPDATA ?? "",
      "uv",
      "python",
      "cpython-3.14-windows-x86_64-none",
    ),
    path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin"),
    path.join(
      process.env.ProgramFiles ?? "C:\\Program Files",
      "Git",
      "usr",
      "bin",
    ),
    path.join(
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
      "Git",
      "bin",
    ),
    path.join(
      process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
      "Git",
      "usr",
      "bin",
    ),
  ].filter(
    (candidate) => path.isAbsolute(candidate) && fs.existsSync(candidate),
  );
}

export function getWindowsCommandCandidatePaths(command: string) {
  if (process.platform !== "win32") {
    return [];
  }

  const executable = command.toLowerCase().endsWith(".exe")
    ? command
    : `${command}.exe`;

  return [
    path.join(getEnvironmentUvToolBinDir(), executable),
    path.join(process.env.USERPROFILE ?? "", ".local", "bin", executable),
    path.join(
      process.env.APPDATA ?? "",
      "Python",
      "Python314",
      "Scripts",
      executable,
    ),
  ].filter(
    (candidate) => path.isAbsolute(candidate) && fs.existsSync(candidate),
  );
}

export function applyRuntimePathFixes(env: Record<string, string | undefined>) {
  applyEnvironmentUvEnv(env);
  const pathKey = getRuntimePathKey(env);
  const existingPath = env[pathKey] ?? env.PATH ?? process.env.PATH ?? "";
  const pathParts = existingPath
    .split(path.delimiter)
    .filter((part) => part.trim().length > 0);
  const normalizedExisting = new Set(
    pathParts.map((part) => path.resolve(part).toLowerCase()),
  );
  const prefixes = getWindowsRuntimePathPrefixes().filter(
    (prefix) => !normalizedExisting.has(path.resolve(prefix).toLowerCase()),
  );
  const fixedPath = [...prefixes, ...pathParts].join(path.delimiter);

  env[pathKey] = fixedPath;
  env.PATH = fixedPath;
}

/** The very first install must also find a freshly bootstrapped uv binary. */
export function applyEnvironmentPathFixes(env: NodeJS.ProcessEnv) {
  applyRuntimePathFixes(env);
  const home = process.platform === "win32" ? env.USERPROFILE : env.HOME;
  const prefixes = [
    getEnvironmentUvToolBinDir(),
    home && path.join(home, ".local", "bin"),
    process.platform === "win32" &&
      env.APPDATA &&
      path.join(env.APPDATA, "Python", "Python314", "Scripts"),
  ].filter((entry): entry is string => !!entry && path.isAbsolute(entry));
  const parts = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const value = [...new Set([...prefixes, ...parts])].join(path.delimiter);
  env[getRuntimePathKey(env)] = env.PATH = value;
}
