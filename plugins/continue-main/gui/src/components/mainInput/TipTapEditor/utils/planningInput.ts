import type { JSONContent } from "@tiptap/react";
import type { InputModifiers, SlashCommandDescWithSource } from "core";

type Planner = "bvc" | "council";

// A dialog opened as a preview must remain read-only if the mode changes
// before submit. This extra bit can only restrict an existing permission.
export type PlannerInputModifiers = InputModifiers & {
  planningPreviewOnly?: boolean;
};

export function isPlanner(command?: { name: string; source?: string }) {
  return (
    command?.source === "built-in-legacy" &&
    (command.name === "bvc" || command.name === "council")
  );
}
export function hasBuiltinPlanner(
  commands: SlashCommandDescWithSource[] = [],
  name: Planner = "bvc",
) {
  // Same name resolution as renderSlashCommandPrompt and llmStreamChat.
  const command = commands.find((c) => c.name === name);
  return command?.source === "built-in-legacy" && command.isLegacy === true;
}

// "agent" is the internal name of Edit. Only explicitly writable modes
// may create plan files, including when restoring an older session.
export const planningPreviewOnly = (mode: string) =>
  mode !== "agent" && mode !== "full";

// Built-in planners read their settings from input. The host resolves the
// command by name, so it only needs the extra permission bit for a preview.
export function commandForStream(
  command: SlashCommandDescWithSource,
  previewOnly: boolean,
): SlashCommandDescWithSource {
  if (!isPlanner(command)) return command;
  const { name, description, source, isLegacy } = command;
  return {
    name,
    description,
    source,
    isLegacy,
    ...(previewOnly || command.params?.bvcPreviewOnly === true
      ? { params: { bvcPreviewOnly: true } }
      : {}),
  };
}

function plannerPromptName(editor?: JSONContent): Planner | undefined {
  if (!Array.isArray(editor?.content)) return;
  const prompt = editor?.content
    ?.filter((b) => b.type === "prompt-block")
    .at(-1);
  const name = prompt?.attrs?.item?.name;
  return name === "bvc" || name === "council" ? name : undefined;
}

/** Never send a planner report to an unrelated Chat provider to name a session. */
export function localPlannerTitle(editor?: JSONContent) {
  const command = plannerPromptName(editor);
  if (!command) return;
  const paragraph = editor?.content?.find(
    (block) =>
      block.type === "paragraph" &&
      block.content?.some((part) => part.text?.trim()),
  );
  const task = paragraph?.content
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();
  const label = command === "bvc" ? "BVC" : "Council";
  return task ? label + " · " + task.split("\n")[0] : label;
}

// A profile can prefill an @currentFile mention before any typed text.
// Neither its display name nor its contents are command syntax.
export function firstUserText(nodes: JSONContent[] = []) {
  return nodes.findIndex(
    (node) =>
      node.type !== "mention" && (node.type !== "text" || !!node.text?.trim()),
  );
}

/** Match only the first user paragraph. Highlighted code and images are
 * attached at position zero, even when the user types the command first. */
function pastedCommand(editor: JSONContent) {
  const blocks = editor.content ?? [];
  if (blocks.some((b) => b.type === "prompt-block")) return;
  const index = blocks.findIndex((b) => {
    if (b.type === "code-block" || b.type === "image") return false;
    return b.type !== "paragraph" || firstUserText(b.content) !== -1;
  });
  const first = blocks[index];
  if (first?.type !== "paragraph" || !first.content) return;
  const offset = firstUserText(first.content);
  const text = first.content[offset];
  if (text?.type !== "text") return;
  const match = /^\s*\/(bvc|council)(?:\s+|$)/i.exec(text.text ?? "");
  if (!match) return;
  const name = match[1].toLowerCase() as Planner;
  const tail = text.text!.slice(match[0].length);
  const next = blocks.slice();
  const content = first.content.slice();
  if (tail) content[offset] = { ...text, text: tail };
  else content.splice(offset, 1);
  next[index] = { ...first, content };
  next.unshift({
    type: "prompt-block",
    attrs: {
      item: {
        name,
        description: name === "bvc" ? "BVC" : "Council",
        content: "",
        id: { providerTitle: "prompt", itemId: name },
      },
    },
  });
  return { name, input: { ...editor, content: next } };
}

// Keep a draft in the editor when planning cannot run. A planning request
// must never fall through to a native agent, inline edit or regular chat.
export function resolvePlanningInput(
  editor: JSONContent,
  commands: SlashCommandDescWithSource[] = [],
  inlineEdit = false,
) {
  const selected = plannerPromptName(editor);
  const request = selected
    ? { name: selected, input: editor }
    : pastedCommand(editor);
  if (!request) return;
  if (inlineEdit)
    return {
      error: "Exit inline editing to use BVC or Council in the main chat.",
    };
  if (!hasBuiltinPlanner(commands, request.name))
    return {
      error:
        "This built-in planner is unavailable in the active profile. Check the command and model settings.",
    };
  if (editor.content?.some((block) => block.type === "image"))
    return {
      error:
        "BVC and Council use text and code. Remove the image or describe it before planning.",
    };
  return request;
}
