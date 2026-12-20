import type { Disposable, Extension, Uri } from "vscode";
import type { API, GitExtension, Repository } from "../otherExtensions/git";

/** The built-in Git model can be disabled or reloaded while a window is open. */
export function activeGit(
  extension: Pick<Extension<GitExtension>, "isActive" | "exports"> | undefined,
): API | undefined {
  if (!extension?.isActive || !extension.exports?.enabled) return;
  try {
    return extension.exports.getAPI(1);
  } catch {
    // Deactivation between the enablement check and the API call.
    return undefined;
  }
}

/** Share only the pending startup wait. Never cache a branch or an absence.
 * The native Git API owns the list of repositories and nested worktrees.
 */
const starting = new WeakMap<API, Promise<void>>();

function ready(api: API) {
  const prior = starting.get(api);
  if (prior) return prior;
  const wait = new Promise<void>((resolve) => {
    let listener: Disposable | undefined;
    let settled = false;
    const timeout = setTimeout(finish, 2000);
    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      listener?.dispose();
      resolve();
    }
    listener = api.onDidChangeState((state) => {
      if (state === "initialized") finish();
    });
    if (settled) listener.dispose();
    else if (api.state === "initialized") finish();
  }).finally(() => starting.delete(api));
  starting.set(api, wait);
  return wait;
}

export async function lookupRepository(
  api: API | undefined,
  dir: Uri,
): Promise<Repository | undefined> {
  if (!api) return;
  const found = api.getRepository(dir);
  if (found || api.state !== "uninitialized") return found ?? undefined;
  await ready(api);
  return api.getRepository(dir) ?? undefined;
}
