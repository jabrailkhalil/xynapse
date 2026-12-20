import { cleanRuntimeOutputForChat, sanitizeLabOutput } from "./output";

/** The native renderer flushes Markdown lines. OSC/CSI escapes, tool headers
 * and spinner labels can span many pipe writes, even in the middle of UTF-8. */
export function terminalOutput(emit: (text: string) => void) {
  let terminal = false;
  let tail = "";
  let hiddenLines = 0;
  let hasOutput = false;
  let blank = false;

  function render(line: string) {
    const visible = sanitizeLabOutput(line);
    if (hiddenLines) {
      // read_file may truncate the display before the requested line count.
      if (
        visible.startsWith("… output truncated for display") ||
        visible.trim() === "End of Xynapse internal prompt."
      )
        hiddenLines = 0;
      else hiddenLines--;
      return;
    }
    const prompt =
      /^[✓✔]\s+📄 Read (?:.*[\\/])?\.xynapse[\\/]runtime[\\/]prompts[\\/].+ \(lines (\d+)-(\d+) of \d+\)\s*$/.exec(
        visible,
      );
    if (prompt) {
      hiddenLines = Math.max(
        0,
        Math.min(1_000, Number(prompt[2]) - Number(prompt[1]) + 1),
      );
      return;
    }
    const withoutSpinner = line.includes("\x1b[2K")
      ? visible
          .replace(/✔ 🧬 Xynapse (?:done|incomplete)(?=\r?\n?$)/, "")
          .replace(
            /✘ Xynapse request failed(?=\r?\n?$)/,
            "\nXynapse request failed",
          )
      : visible;
    const text = cleanRuntimeOutputForChat(withoutSpinner);
    if (text) {
      emit((blank ? "\n" : "") + text);
      hasOutput = true;
      blank = false;
    } else if (hasOutput && visible === "\n") {
      blank = true;
    }
  }

  return {
    push(chunk: string) {
      terminal ||= chunk.includes("\x1b");
      if (!terminal) {
        // Plain wrappers stream text directly, including isolated newlines.
        const prefix = hasOutput ? /^\n{1,2}/.exec(chunk)?.[0] ?? "" : "";
        const text =
          prefix + cleanRuntimeOutputForChat(sanitizeLabOutput(chunk));
        if (text) {
          emit(text);
          hasOutput = true;
        }
        return;
      }
      const lines = (tail + chunk).split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) render(line.replace(/\r$/, "") + "\n");
      if (tail.length >= 256 * 1024) {
        render(tail);
        tail = "";
      }
    },
    finish() {
      if (tail) render(tail);
      tail = "";
    },
  };
}
