import Image from "@tiptap/extension-image";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { JSONContent } from "@tiptap/react";
import {
  ContextItemWithId,
  MessagePart,
  RangeInFile,
  TextMessagePart,
} from "core";
import { ctxItemToRifWithContents } from "core/commands/util";
import { getUriDescription } from "core/util/uri";
import { CodeBlock, Mention, PromptBlock } from "../extensions";
import { firstUserText } from "./planningInput";
import { GetContextRequest } from "./types";

interface MentionAttrs {
  label: string;
  id: string;
  itemType?: string;
  query?: string;
}

function resolvePromptBlock(p: JSONContent): string | undefined {
  return p.attrs?.item?.name;
}

function resolveParagraph(p: JSONContent) {
  const contextRequests: GetContextRequest[] = [];

  const segments = (p.content || []).map((child) => {
    switch (child.type) {
      case Text.name:
        return child.text;
      case Mention.name:
        const attrs = child.attrs as MentionAttrs;
        contextRequests.push({
          provider:
            attrs.itemType === "contextProvider" ? attrs.id : attrs.itemType!,
          query: attrs.query,
        });
        return child.attrs?.renderInlineAs ?? child.attrs?.label;

      default:
        console.warn("Unexpected child type", child.type);
        return "";
    }
  });

  return { segments, requests: contextRequests };
}

export function processEditorContent(editorState: JSONContent) {
  const contextRequests: GetContextRequest[] = [];
  const selectedCode: RangeInFile[] = [];
  let slashCommandName: string | undefined;
  let promptBlockContent: string | undefined;

  const parts: MessagePart[] = [];
  // Only user paragraphs can supply a planner task or flags. The full
  // display text still includes selections in their original positions.
  const paragraphs: string[] = [];
  for (const p of editorState?.content || []) {
    switch (p.type) {
      case PromptBlock.name:
        slashCommandName = resolvePromptBlock(p);
        // Extract hidden content from prompt block (used by council dialog etc.)
        promptBlockContent = p.attrs?.item?.content || undefined;
        break;
      case Paragraph.name:
        const { segments, requests } = resolveParagraph(p);
        const raw = segments.join("");
        const offset = paragraphs.length ? 0 : firstUserText(p.content);
        if (offset >= 0) {
          // Leading mentions are still attached by contextRequests.
          paragraphs.push(offset ? segments.slice(offset).join("") : raw);
        }
        const text = raw.trimStart();

        contextRequests.push(...requests);

        if (text) {
          // Merge with previous text part if possible
          if (parts[parts.length - 1]?.type === "text") {
            (parts[parts.length - 1] as TextMessagePart).text += "\n" + text;
          } else {
            parts.push({ type: "text", text });
          }
        }
        break;
      case CodeBlock.name:
        if (!p.attrs?.item) {
          console.warn("codeBlock has no item attribute");
          break;
        }

        const contextItem = p.attrs.item as ContextItemWithId;
        const rif = ctxItemToRifWithContents(contextItem, true);
        if (p.attrs.selectionRange?.start && p.attrs.selectionRange?.end) {
          rif.range = p.attrs.selectionRange;
        }
        selectedCode.push(rif);

        // If editing, only include in selectedCode
        if (contextItem.editing) {
          break;
        }

        const { extension, relativePathOrBasename } = getUriDescription(
          rif.filepath,
          window.workspacePaths ?? [],
        );
        const codeText = `\n\`\`\`${extension} ${relativePathOrBasename} (${
          rif.range.start.line + 1
        }-${rif.range.end.line + 1})\n${contextItem.content}\n\`\`\`\n`;

        if (parts[parts.length - 1]?.type === "text") {
          (parts[parts.length - 1] as TextMessagePart).text += "\n" + codeText;
        } else {
          parts.push({ type: "text", text: codeText });
        }
        break;
      case Image.name:
        parts.push({
          type: "imageUrl",
          imageUrl: { url: p.attrs?.src },
        });
        break;
      default: {
        console.warn("Unexpected content type", p.type);
      }
    }
  }

  return {
    parts,
    contextRequests,
    selectedCode,
    slashCommandName,
    promptBlockContent,
    plannerTask: paragraphs.join("\n").trimStart(),
  };
}
