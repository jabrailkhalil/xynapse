import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { inspectEnvironment, inspectInstallation } from "./probes";

const probe = vi.hoisted(() =>
  vi.fn<
    (
      program: string,
      args: string[],
      options: unknown,
    ) => Promise<{ stdout: string }>
  >(),
);
vi.mock("node:child_process", () => ({
  execFile: Object.assign(vi.fn(), {
    [Symbol.for("nodejs.util.promisify.custom")]: probe,
  }),
}));
vi.mock("node:fs", () => ({ existsSync: () => true }));
vi.mock("./variables", () => ({
  toolEnvironment: () => ({ PATH: "synthetic" }),
}));
vi.mock("./paths", () => ({
  getEnvironmentUvToolDir: () => path.resolve("synthetic/tools"),
  getWindowsCommandCandidatePaths: () => [],
}));

afterEach(() => probe.mockReset());

describe("offline installation checks", () => {
  it("probes once per component with no downloads and a deadline", async () => {
    const signal = new AbortController().signal;
    const python = path.resolve("synthetic/python");
    probe.mockImplementation(async (program, args) => {
      if (program === "git")
        return { stdout: args.includes("status") ? " M file\n" : "abcdef\n" };
      if (program === "py" || args[0].startsWith("python3."))
        throw new Error("Not installed");
      if (program === "uv") return { stdout: python + "\n" };
      if (program === python) return { stdout: "Python 3.14.2\n" };
      return { stdout: "" };
    });
    const root = path.resolve("synthetic/O'Brien & Co");
    expect(await inspectEnvironment(root, signal)).toEqual({
      fccInstalled: true,
      clientInstalled: true,
      upstreamCommit: "abcdef",
      upstreamDirty: true,
      uvInstalled: true,
      python314Installed: true,
    });
    expect(
      probe.mock.calls.filter(([, args]) =>
        args.includes("import cli.entrypoints"),
      ),
    ).toHaveLength(1);
    expect(
      probe.mock.calls.find(([, args]) => args.includes("status"))?.[1],
    ).toEqual(["-C", root, "status", "--short"]);
    for (const [, args, options] of probe.mock.calls) {
      expect(args).not.toContain("install");
      expect(options).toMatchObject({
        signal,
        windowsHide: true,
        timeout: 2500,
        env: {
          UV_OFFLINE: "true",
          UV_PYTHON_DOWNLOADS: "never",
          GIT_OPTIONAL_LOCKS: "0",
        },
      });
    }
  });

  it("requires a real package import and does not expose errors", async () => {
    probe.mockImplementation(async (_, args) => {
      if (args.includes("import cli.entrypoints"))
        throw new Error("test-private");
      return { stdout: "ok" };
    });
    expect(await inspectInstallation(new AbortController().signal)).toEqual({
      clientInstalled: false,
      fccInstalled: false,
    });
  });
  it("spawns nothing after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(inspectInstallation(controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(probe).not.toHaveBeenCalled();
  });
});
