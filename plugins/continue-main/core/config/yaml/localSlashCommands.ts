import type { SlashCommandDescription } from "../..";
import { defaultConfig } from "../default";

/** Upgrade a previously generated profile in memory without touching the file. */
export function localSlashCommands(raw: unknown): SlashCommandDescription[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  if (!("slashCommands" in raw)) return defaultConfig.slashCommands;
  // An explicit allowlist, including an empty one, overrides the defaults.
  if (!Array.isArray(raw.slashCommands)) return [];
  return raw.slashCommands.filter(
    (item) => typeof item?.name === "string" && item.name.length > 0,
  );
}
