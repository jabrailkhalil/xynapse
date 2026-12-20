import { type CoreConversationTurn } from "./protocol";

function stripAnsiControlSequences(text: string) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07]*?(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, "")
    .replace(/\x1b[0-9=>]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

export function sanitizeLabOutput(text: string) {
  return stripAnsiControlSequences(text)
    .replace(/\.claw\b/g, ".xynapse")
    .replace(/\bCLAW_CONFIG_HOME\b/g, "XYNAPSE_CONFIG_HOME")
    .replace(/\bglob_search\b/g, "file_search")
    .replace(/\bgrep_search\b/g, "text_search")
    .replace(/\bGlob\b/g, "File search")
    .replace(/\bGrep\b/g, "Text search")
    .replace(/🦀/g, "🧬")
    .replace(/^claw\s+v/gim, "Xynapse runtime v")
    .replace(/\bclaw-code\b/gi, "Xynapse runtime")
    .replace(/\bclaw\.exe\b/gi, "xynapse.exe")
    .replace(/\bclaw\b/gi, "Xynapse runtime")
    .replace(new RegExp(`\\b${["cla", "ude"].join("")}\\b`, "gi"), "Xynapse");
}

function stripRuntimePromptFileEcho(text: string) {
  return text
    .replace(
      /(?:^|\n)\s*read_file\s*\n\s*.*(?:Reading|Read)\s+.*\.xynapse[\\/]runtime[\\/]prompts[^\n]*(?:\n|$)/gim,
      "\n",
    )
    .replace(
      /^.*(?:Reading|Read)\s+.*\.xynapse[\\/]runtime[\\/]prompts[^\n]*(?:\n|$)/gim,
      "",
    )
    .replace(
      /(?:^|\n)Workspace root:[\s\S]*?\nEnd of Xynapse internal prompt\.\s*(?:\n|$)/g,
      "\n",
    )
    .replace(
      /(?:^|\n)Workspace root:[\s\S]*?\nUser task:\s*\n+[^\n]*(?:\n|$)/g,
      "\n",
    );
}

export function cleanRuntimeOutputForChat(text: string) {
  return stripRuntimePromptFileEcho(text)
    .replace(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*/gm, "")
    .replace(/^.*?\bXynapse thinking\.\.\.\s*/gm, "")
    .replace(/\s*╭─\s*([^─]+?)\s*─╮\s*/g, "\n$1\n")
    .replace(/^╭─\s*([^─]+?)\s*─╮\s*$/gm, "\n$1")
    .replace(/^╰[─╯]+$/gm, "")
    .replace(/^│\s?/gm, "")
    .replace(/^╰─$/gm, "")
    .replace(/\\\?\\([A-Za-z]:\\)/g, "$1")
    .replace(/\?\\([A-Za-z]:\\)/g, "$1")
    .replace(/^\s*Open Xynapse Lab help from the IDE for usage\.\s*$/gim, "")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n");
}

export function isNoContentAssistantStreamError(text: string) {
  return /assistant stream (produced|ended with).*no content/i.test(text);
}

export function hasSuccessfulWorkspaceMutation(text: string) {
  // A failure message such as "Could not write: file was not created"
  // must not turn a nonzero process exit into a successful edit.
  return text
    .split(/\r?\n/)
    .some(
      (line) =>
        /^[\s✓✔•●└─⎿]*(?:Edited|Wrote|Created|Updated|Deleted)\b/i.test(line) &&
        !/\b(?:not|nothing|failed|denied|unable)\b/i.test(line),
    );
}

export function buildToolOnlyCompletionMessage(text: string) {
  const edited = /\bEdited\b/i.test(text);
  const wrote = /\bWrote\b/i.test(text);

  if (edited && wrote) {
    return "\nXynapse applied the requested file changes and wrote the needed files.\n";
  }
  if (edited) {
    return "\nXynapse applied the requested file changes.\n";
  }
  if (wrote) {
    return "\nXynapse wrote the requested files.\n";
  }
  return "\nXynapse completed the requested workspace changes.\n";
}

function stripNoContentAssistantError(text: string) {
  const markers = ["Xynapse request failed", "[error-kind:"];
  const cutAt = markers
    .map((marker) => text.lastIndexOf(marker))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];

  if (cutAt === undefined) {
    return text;
  }

  const suffix = text.slice(cutAt);
  if (!isNoContentAssistantStreamError(suffix)) {
    return text;
  }

  return text.slice(0, cutAt).trimEnd();
}

export function recoverToolOnlyConversationTurn(
  turn: CoreConversationTurn,
): CoreConversationTurn {
  if (
    turn.exitCode === 0 ||
    turn.exitCode === null ||
    !isNoContentAssistantStreamError(turn.assistant) ||
    !hasSuccessfulWorkspaceMutation(turn.assistant)
  ) {
    return turn;
  }

  const assistant = stripNoContentAssistantError(turn.assistant);
  return {
    ...turn,
    assistant: `${assistant}${buildToolOnlyCompletionMessage(turn.assistant)}`,
    exitCode: 0,
  };
}

export function providerEnvSummary(merged: NodeJS.ProcessEnv) {
  const present = (key: string) => (merged[key]?.trim() ? "present" : "absent");
  const value = (key: string) => {
    const raw = merged[key]?.trim();
    if (!raw) return "default";
    try {
      const url = new URL(raw);
      return ["http:", "https:"].includes(url.protocol)
        ? url.origin
        : "configured";
    } catch {
      return "configured";
    }
  };

  return [
    `yandex=${present("YANDEX_API_KEY")}`,
    `yandexBase=${value("YANDEX_BASE_URL")}`,
    `yandexFolder=${present("YANDEX_FOLDER_ID")}`,
    `openai=${present("OPENAI_API_KEY")}`,
    `openaiBase=${value("OPENAI_BASE_URL")}`,
    `dashscope=${present("DASHSCOPE_API_KEY")}`,
    `xai=${present("XAI_API_KEY")}`,
  ].join(" ");
}

export function stripAnsiForEnvironment(text: string) {
  return text.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}
