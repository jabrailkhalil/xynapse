import type { Uri } from "vscode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { API, GitExtension, Repository } from "../otherExtensions/git";
import { activeGit, lookupRepository } from "./gitLookup";

const dir = { path: "/app" } as Uri;

function fixture() {
  const dispose = vi.fn();
  const repo = { rootUri: dir } as Repository;
  let init: (state: string) => void = () => undefined;
  const getRepository = vi.fn<API["getRepository"]>().mockReturnValue(null);
  const onDidChangeState = vi.fn((cb: (s: string) => void) => {
    init = cb;
    return { dispose };
  });
  const api = {
    state: "uninitialized",
    getRepository,
    onDidChangeState,
  } as unknown as API;
  return {
    api,
    getRepository,
    onDidChangeState,
    dispose,
    repo,
    ready: () => init("initialized"),
  };
}

describe("Git lookup", () => {
  afterEach(() => vi.useRealTimers());

  it("does not activate or call disabled Git", async () => {
    const getAPI = vi.fn();
    const git = { enabled: false, getAPI } as unknown as GitExtension;
    expect(activeGit({ isActive: false, exports: git })).toBeUndefined();
    expect(activeGit({ isActive: true, exports: git })).toBeUndefined();
    expect(activeGit(undefined)).toBeUndefined();
    expect(getAPI).not.toHaveBeenCalled();
    await expect(lookupRepository(undefined, dir)).resolves.toBeUndefined();
  });

  it("handles deactivation without logging private repository state", () => {
    const getAPI = vi.fn(() => {
      throw Error("deactivated");
    });
    const git = { enabled: true, getAPI } as unknown as GitExtension;
    expect(activeGit({ isActive: true, exports: git })).toBeUndefined();
    expect(getAPI).toHaveBeenCalledWith(1);
  });

  it("waits for one event across concurrent queries and disposes promptly", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const first = lookupRepository(f.api, dir);
    const second = lookupRepository(f.api, dir);
    expect(f.onDidChangeState).toHaveBeenCalledTimes(1);
    f.getRepository.mockReturnValue(f.repo);
    f.ready();
    expect(await first).toBe(f.repo);
    expect(await second).toBe(f.repo);
    expect(f.dispose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not globally cache a missing or closed repository", async () => {
    const f = fixture();
    const ready = { ...f.api, state: "initialized" as const };
    expect(await lookupRepository(ready, dir)).toBeUndefined();
    f.getRepository.mockReturnValueOnce(f.repo);
    expect(await lookupRepository(ready, dir)).toBe(f.repo);
    expect(await lookupRepository(ready, dir)).toBeUndefined();
    expect(f.onDidChangeState).not.toHaveBeenCalled();
  });

  it("bounds startup even if the Git extension never finishes initializing", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const first = lookupRepository(f.api, dir);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await first).toBeUndefined();
    expect(f.dispose).toHaveBeenCalledOnce();
    f.getRepository.mockReturnValue(f.repo);
    expect(await lookupRepository(f.api, dir)).toBe(f.repo);
  });
});
