import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRuntimeExecutable, runtimeBinaryName } from "./executable";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xynapse-cli-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function fixture(...parts: string[]) {
  const file = path.join(root, ...parts, runtimeBinaryName);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "inert test file", { mode: 0o700 });
  return fs.realpathSync.native(file);
}

function lookup(
  overrides: Partial<Parameters<typeof findRuntimeExecutable>[0]> = {},
) {
  return findRuntimeExecutable({
    cwd: path.join(root, "project"),
    extensionPath: path.join(root, "assistant"),
    workspaceRoots: [path.join(root, "other-folder")],
    trusted: false,
    development: false,
    searchPath: "",
    editorPath: path.join(root, "editor", runtimeBinaryName),
    ...overrides,
  });
}

describe("native executable ownership", () => {
  it("uses the bundled file ahead of PATH and ignores workspace values until trusted", () => {
    const file = fixture("assistant", "bin");
    const workspace = fixture("project", "bin");
    const searchPath = path.dirname(fixture("tools"));
    expect(lookup({ workspace, searchPath })).toEqual({
      file,
      source: "bundled",
      confirm: false,
    });
    expect(lookup({ workspace, searchPath, trusted: true })).toEqual({
      file: workspace,
      source: "workspace",
      confirm: true,
    });
  });
  it("honors a user selection and treats the setting's empty default as absent", () => {
    fixture("assistant", "bin");
    const user = fixture("user");
    const environment = fixture("environment");
    expect(lookup({ user, environment })).toEqual({
      file: user,
      source: "user",
      confirm: false,
    });
    expect(lookup({ user: "  ", environment })).toEqual({
      file: environment,
      source: "environment",
      confirm: false,
    });
    expect(lookup({ user, workspace: "" })).toMatchObject({ file: user });
  });
  it("does not execute directories or silently replace a broken explicit setting", () => {
    fixture("assistant", "bin");
    const directory = path.dirname(fixture("custom"));
    expect(lookup({ user: directory })).toEqual({ missing: directory });
    expect(lookup({ user: "missing-cli" })).toEqual({ missing: "missing-cli" });
  });
  it("ignores project, sibling workspace, relative and editor paths on PATH", () => {
    const paths = [
      fixture("project"),
      fixture("other-folder"),
      fixture("editor"),
    ].map((f) => path.dirname(f));
    paths.push(".", "");
    expect(lookup({ searchPath: paths.join(path.delimiter) })).toBeUndefined();
    const file = fixture("tools");
    const searchPath = [...paths, path.dirname(file)].join(path.delimiter);
    expect(lookup({ searchPath })).toEqual({
      file,
      source: "path",
      confirm: false,
    });
    expect(lookup({ searchPath, user: "xynapse" })).toMatchObject({
      file,
      source: "user",
    });
  });
  it("requires trust and confirmation for a relative project override", () => {
    const file = fixture("project", "bin");
    const user = path.join("bin", runtimeBinaryName);
    expect(lookup({ user })).toEqual({ missing: user });
    expect(lookup({ user, trusted: true })).toMatchObject({
      file,
      confirm: true,
    });
    expect(lookup({ user: file })).toEqual({ missing: file });
  });
  it("keeps local debug builds opt-in and limited to trusted development sessions", () => {
    const file = fixture(
      "project",
      ".external",
      "xynapse-runtime",
      "rust",
      "target",
      "debug",
    );
    expect(lookup({ development: true })).toBeUndefined();
    expect(lookup({ trusted: true })).toBeUndefined();
    expect(lookup({ development: true, trusted: true })).toEqual({
      file,
      source: "development",
      confirm: true,
    });
  });
  it("rejects a directory in place of the bundled executable", () => {
    fs.mkdirSync(path.join(root, "assistant", "bin", runtimeBinaryName), {
      recursive: true,
    });
    expect(lookup()).toBeUndefined();
  });
  it("does not follow a linked extension bin directory or PATH entry into a workspace", () => {
    const projectBin = path.dirname(fixture("project", "bin"));
    fs.mkdirSync(path.join(root, "assistant"));
    const linked = path.join(root, "assistant", "bin");
    fs.symlinkSync(
      projectBin,
      linked,
      process.platform === "win32" ? "junction" : "dir",
    );
    expect(lookup({ searchPath: linked })).toBeUndefined();
  });
});
