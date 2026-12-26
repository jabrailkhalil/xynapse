import * as fs from "node:fs";
import * as path from "node:path";

export type RuntimeExecutable = {
  file: string;
  source:
    | "user"
    | "environment"
    | "workspace"
    | "bundled"
    | "development"
    | "path";
  confirm: boolean;
};

type Lookup = {
  cwd: string;
  extensionPath: string;
  workspaceRoots: string[];
  trusted: boolean;
  user?: string;
  workspace?: string;
  environment?: string;
  searchPath?: string;
  editorPath: string;
  development: boolean;
};

export const runtimeBinaryName =
  process.platform === "win32" ? "xynapse.exe" : "xynapse";

function realFile(file: string) {
  try {
    const real = fs.realpathSync.native(file);
    if (!fs.statSync(real).isFile()) return;
    if (process.platform !== "win32") fs.accessSync(real, fs.constants.X_OK);
    return real;
  } catch {
    return undefined;
  }
}

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return (
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
}

/** Resolve an absolute file before spawn. Never ask a shell or the current
 * directory to locate a bare command, especially on Windows. */
export function findRuntimeExecutable(
  options: Lookup,
): RuntimeExecutable | { missing: string } | undefined {
  const roots = [options.cwd, ...options.workspaceRoots].map((root) => {
    try {
      return fs.realpathSync.native(root);
    } catch {
      return path.resolve(root);
    }
  });
  const local = (file: string) => roots.some((root) => inside(root, file));
  const editor = realFile(options.editorPath) ?? options.editorPath;
  function candidate(file: string) {
    const real = realFile(file);
    // Portable Xynapse.exe is the IDE and shares the native CLI basename.
    if (!real || !path.relative(editor, real)) return;
    return real;
  }
  function search(name: string) {
    const filename =
      process.platform === "win32" && !path.extname(name)
        ? name + ".exe"
        : name;
    for (const dir of options.searchPath?.split(path.delimiter) ?? []) {
      if (!path.isAbsolute(dir) || local(dir)) continue;
      const file = candidate(path.join(dir, filename));
      if (file && !local(file)) return file;
    }
  }

  const user = options.user?.trim();
  const environment = options.environment?.trim();
  const project = options.trusted && options.workspace?.trim();
  const override = project && project !== (user || environment);
  const configured = (override && project) || user || environment;
  if (configured) {
    const absolute = path.isAbsolute(configured);
    const relative = !absolute && /[\\/]/.test(configured);
    const file = absolute
      ? candidate(configured)
      : relative
      ? options.trusted
        ? candidate(path.resolve(options.cwd, configured))
        : undefined
      : search(configured);
    if (!file) return { missing: configured };
    const confirm = Boolean(override || relative || local(file));
    if (confirm && !options.trusted) return { missing: configured };
    return {
      file,
      source: override ? "workspace" : user ? "user" : "environment",
      confirm,
    };
  }

  const bundled = candidate(
    path.join(options.extensionPath, "bin", runtimeBinaryName),
  );
  if (
    bundled &&
    inside(fs.realpathSync.native(options.extensionPath), bundled)
  ) {
    return { file: bundled, source: "bundled", confirm: false };
  }

  if (options.development && options.trusted) {
    for (const base of [
      options.cwd,
      path.resolve(options.extensionPath, "../../.."),
    ]) {
      const file = candidate(
        path.join(
          base,
          ".external/xynapse-runtime/rust/target/debug",
          runtimeBinaryName,
        ),
      );
      if (file) return { file, source: "development", confirm: true };
    }
  }
  const file = search(runtimeBinaryName);
  if (file) return { file, source: "path", confirm: false };
  return undefined;
}
