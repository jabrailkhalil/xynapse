import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodePatch, maxPatchBytes, patchChoices } from "./patchChoices";
import { compareBvcPatches } from "./compareBvcPatches";

const mocks = vi.hoisted(() => ({
  pickFiles: vi.fn(),
  pick: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  open: vi.fn(),
  execute: vi.fn(),
  stat: vi.fn(),
  read: vi.fn(),
  docs: [] as { isDirty: boolean; uri: { fsPath: string; scheme: string } }[],
}));
vi.mock("vscode", () => ({
  FileType: { File: 1 },
  window: {
    showOpenDialog: mocks.pickFiles,
    showQuickPick: mocks.pick,
    showWarningMessage: mocks.warn,
    showErrorMessage: mocks.error,
    showTextDocument: mocks.open,
  },
  workspace: {
    fs: { stat: mocks.stat, readFile: mocks.read },
    textDocuments: mocks.docs,
  },
  commands: { executeCommand: mocks.execute },
}));

const files = ["a", "b", "c"].map((s) => ({
  scheme: "file",
  fsPath: "/tmp/" + s + ".patch",
}));
const prefix = "--- a/code.ts\n+++ b/code.ts\n@@ -0,0 +1 @@\n";
const diff = (s: string) => prefix + s + "\n";
const text = (s: string) => new TextEncoder().encode(s);

describe("BVC patch menu", () => {
  it("explains ties, identical copies and support", () => {
    const a = { name: "a.diff", content: diff("+x") };
    const b = { name: "b.patch", content: diff("+y") };
    expect(patchChoices([a, b]).items[0].description).toMatch(/Tied/);
    const same = patchChoices([a, a]);
    expect(same.items).toHaveLength(1);
    expect(same.items[0].description).toContain("match");
    expect(patchChoices([b, a, a]).items[0].description).toContain("copies");
  });
  it("does not render patch text, control characters or codicons from filenames", () => {
    const a = {
      name: "$(alert)\u202Efile.diff",
      content: diff("+private line"),
    };
    const view = JSON.stringify(patchChoices([a, a]));
    expect(view).not.toContain("$(alert)");
    expect(view).not.toContain("private line");
    expect(view).not.toContain("\u202E");
  });
  it("accepts a CRLF new-file hunk with non-ASCII text", () => {
    const content = diff("+Пример").replaceAll("\n", "\r\n");
    expect(decodePatch(text(content))).toEqual(content);
  });
  it("rejects malformed, binary, non-UTF8 and large input", () => {
    for (const bad of [
      text("+x"),
      text("--- a\n+++ b\n"),
      text(diff("+\0")),
      Uint8Array.of(255),
      new Uint8Array(maxPatchBytes + 1),
    ])
      expect(() => decodePatch(bad)).toThrow();
  });
});

describe("local review workflow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.docs.length = 0;
    mocks.pickFiles.mockResolvedValue(files);
    mocks.stat.mockResolvedValue({ type: 1, size: 64 });
    mocks.read.mockImplementation(async (file) =>
      text(diff(["+x", "+y", "+x\n+y"][files.indexOf(file)])),
    );
    mocks.pick.mockImplementation(async (items) => items[0]);
  });
  it("opens the top file in preview", async () => {
    await compareBvcPatches();
    expect(mocks.open).toHaveBeenCalledWith(files[2], { preview: true });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("compares the top file against the selected alternative", async () => {
    mocks.pick.mockImplementation(async (items) => items[1]);
    await compareBvcPatches();
    expect(mocks.execute).toHaveBeenCalledWith(
      "vscode.diff",
      files[2],
      files[0],
      expect.stringContaining("3 ↔ 1"),
      { preview: true },
    );
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("cancels without reading or opening anything", async () => {
    mocks.pickFiles.mockResolvedValue(undefined);
    await compareBvcPatches();
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.pickFiles.mockResolvedValue(files);
    mocks.pick.mockResolvedValue(undefined);
    await compareBvcPatches();
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.warn).not.toHaveBeenCalled();
  });
  it("enforces count, scheme, unique paths, dirty state and size before reading", async () => {
    for (const selection of [
      [files[0]],
      [...files, ...files],
      [files[0], files[0]],
      [files[0], { ...files[1], scheme: "https" }],
    ]) {
      mocks.pickFiles.mockResolvedValueOnce(selection);
      await compareBvcPatches();
    }
    mocks.docs.push({ uri: files[0], isDirty: true });
    await compareBvcPatches();
    mocks.docs.length = 0;
    mocks.stat.mockResolvedValue({ type: 1, size: maxPatchBytes + 1 });
    await compareBvcPatches();
    expect(mocks.warn).toHaveBeenCalledTimes(6);
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it("handles changed files when the ranking becomes stale", async () => {
    mocks.pick.mockImplementation(async (items) => {
      mocks.read.mockResolvedValue(text(diff("+new")));
      return items[0];
    });
    await compareBvcPatches();
    expect(mocks.warn).toHaveBeenCalledWith(expect.stringContaining("changed"));
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("keeps internal filesystem errors out of UI", async () => {
    mocks.read.mockRejectedValue(new Error("/private/path"));
    await compareBvcPatches();
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain(
      "/private/path",
    );
    expect(mocks.pick).not.toHaveBeenCalled();
  });
});
