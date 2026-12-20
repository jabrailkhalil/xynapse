import { selectBvcPatchByAgreement } from "../../../../packages/bvc/src/patchAgreement.js";

export type LocalPatch = { name: string; content: string };

export const maxPatchBytes = 512 * 1024;

export function decodePatch(bytes: Uint8Array) {
  if (bytes.byteLength > maxPatchBytes)
    throw new Error("Choose patches up to 512 KiB each.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Choose text patches encoded in UTF-8.");
  }
  if (text.includes("\0")) throw new Error("Binary files cannot be compared.");
  // Require a file and hunk header, including the zero-length ranges for
  // new files. The heuristic is not meaningful for modes or binary-only diffs.
  if (
    !/^--- [^\r\n]*\r?\n\+\+\+ [^\r\n]*\r?\n@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(
      text,
    )
  )
    throw new Error(
      "Choose unified diffs with text hunks, one solution per file.",
    );
  return text;
}

function safeName(name: string) {
  // Avoid rendered codicon syntax and bidirectional overrides from filenames.
  return name.replace(/\$\(|[\p{Cc}\p{Cf}]/gu, "_").slice(0, 100);
}

export function patchChoices(files: readonly LocalPatch[]) {
  const { selected, ranking, priorityTie } = selectBvcPatchByAgreement(
    files.map((f) => f.content),
  );
  if (selected === null) throw new Error("No nonempty patches were selected.");
  const name = (i: number) => "#" + (i + 1) + " " + safeName(files[i].name);
  const counts = ranking.map((group) => group.members.length);
  const one = ranking.length === 1;
  const repeated = !one && counts[0] > counts[1];
  const reason = one
    ? "All patches match after normalization"
    : repeated
      ? "Most identical copies"
      : priorityTie
        ? "Tied on support and similarity · first file breaks the tie"
        : "Most shared changes among equally supported patches";
  const items = ranking.map((group, i) => {
    const index = group.members[0];
    const copies =
      group.members.length === 1
        ? ""
        : " · same as " +
          group.members
            .slice(1)
            .map((j) => name(j))
            .join(", ");
    const noun = group.changedLines === 1 ? "line" : "lines";
    return {
      index,
      label:
        (i === 0 ? "$(file-diff) Open " : "$(diff) Compare with ") +
        name(index),
      description: i === 0 ? reason : "against " + name(selected),
      detail:
        group.changedLines +
        " unique changed " +
        noun +
        " · similarity sum " +
        group.agreement.toFixed(3) +
        " of " +
        (ranking.length - 1) +
        copies,
    };
  });
  return {
    selected,
    items,
    title: "BVC · Compare local patches",
    placeHolder:
      "Review only · no AI requests, tests or edits. File order breaks ties.",
  };
}
