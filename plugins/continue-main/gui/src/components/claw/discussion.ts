import type { ChatMessage } from "core";
import { renderChatMessage } from "core/util/messageContent";
function trimChatContext(text: string, limit = 1_800) {
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, 600)}\n[...trimmed...]\n${text.slice(-limit + 600)}`;
}

export function buildPreviousDiscussion(
  history: Array<{ message?: ChatMessage }>,
) {
  const turns = history
    .filter((item) => {
      const role = item.message?.role;
      return role === "user" || role === "assistant";
    })
    .slice(-8)
    .map((item) => {
      const role = item.message?.role === "assistant" ? "Xynapse" : "User";
      const text = item.message ? renderChatMessage(item.message) : "";
      return `${role}: ${trimChatContext(text.trim())}`;
    })
    .filter((line) => !line.endsWith(": "));

  return trimChatContext(turns.join("\n\n"), 10_000);
}
