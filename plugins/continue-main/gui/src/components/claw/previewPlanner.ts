import type { SlashCommandDescWithSource } from "core";
import type { IIdeMessenger } from "../../context/IdeMessenger";
import type { CouncilConfig } from "../council/CouncilDialog";
import {
  commandForStream,
  hasBuiltinPlanner,
} from "../mainInput/TipTapEditor/utils/planningInput";

export type LabPlanner = "bvc" | "council";

/** Use the same built-in host command as Core. Never embed a configuration
 * in a free-form instruction or let a Lab preview create project files. */
export async function* previewPlanner(
  messenger: Pick<IIdeMessenger, "llmStreamChat">,
  commands: SlashCommandDescWithSource[],
  title: string,
  mode: LabPlanner,
  config: CouncilConfig,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  if (!hasBuiltinPlanner(commands, mode))
    throw new Error("Planner unavailable");
  const command = commands.find((c) => c.name === mode)!;
  const { task, ...params } = config;
  if (!title || !task.trim())
    throw new Error("Select a model and describe the task");
  const response = messenger.llmStreamChat(
    {
      completionOptions: {},
      title,
      messages: [{ role: "user", content: task }],
      legacySlashCommandData: {
        command: commandForStream(command, true),
        input:
          JSON.stringify({ ...params, saveDiscussion: false }) +
          "\n" +
          task.trim(),
        contextItems: [],
        selectedCode: [],
        historyIndex: 0,
      },
    },
    signal,
  );
  for await (const batch of response) {
    if (signal.aborted) return;
    const visible = batch
      .filter((m) => m.role === "assistant" && typeof m.content === "string")
      .map((m) => m.content)
      .join("");
    if (visible) yield visible;
  }
}
