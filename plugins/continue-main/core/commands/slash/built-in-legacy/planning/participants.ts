import type { ILLM } from "../../../../index.js";
import {
  ROLE_PROMPTS,
  DEFAULT_ROLE_PROMPT,
} from "../../../../../packages/bvc/src/prompts.js";
import type { CouncilGuiConfig } from "./input.js";
export interface CouncilAgent {
  name: string;
  systemPrompt: string;
  llm: ILLM;
}

const COUNCIL_DEFAULT_ROLES = ["PM", "Architect", "Developer", "Reviewer"];
const BVC_DEFAULT_ROLES = ["Architect", "Developer", "Reviewer", "Tester"];

function isLLMLike(value: unknown): value is ILLM {
  return isRecord(value) && typeof value.streamChat === "function";
}

export function getAvailableModels(config: unknown, fallbackLlm: ILLM): ILLM[] {
  const seen = new Set<string>();
  const models: ILLM[] = [];

  const configRecord = isRecord(config) ? config : {};
  const byRole = isRecord(configRecord.modelsByRole)
    ? configRecord.modelsByRole
    : {};
  const chat = isRecord(configRecord.selectedModelByRole)
    ? configRecord.selectedModelByRole.chat
    : undefined;
  const preferred = isLLMLike(chat) ? chat : fallbackLlm;
  const available: ILLM[] = [];
  for (const role of ["chat", "edit", "apply", "summarize"]) {
    const roleModels = byRole[role];
    if (Array.isArray(roleModels))
      available.push(...roleModels.filter(isLLMLike));
  }
  const topLevelModels = configRecord.models;
  if (Array.isArray(topLevelModels))
    available.push(...topLevelModels.filter(isLLMLike));

  // An implicit first draft, judge and synthesizer follow the chat picker.
  // Only reorder the existing pool. Explicit roles still resolve by title.
  if (preferred) {
    let index = available.indexOf(preferred);
    if (index < 0) {
      const key = getBvcModelIdentity(preferred);
      index = available.findIndex((model) => getBvcModelIdentity(model) === key);
    }
    if (index > 0) available.unshift(...available.splice(index, 1));
  }
  for (const model of available) {
    const key = getBvcModelIdentity(model);
    if (seen.has(key)) continue;
    seen.add(key);
    models.push(model);
  }

  if (models.length === 0 && fallbackLlm) {
    models.push(fallbackLlm);
  }

  return models;
}

export function findModelByTitle(
  models: ILLM[],
  title: string,
): ILLM | undefined {
  const exact = models.filter((m) => m.title === title);
  const matches = exact.length
    ? exact
    : models.filter((m) => m.model === title);
  return matches.length === 1 ? matches[0] : undefined;
}

function getPromptForRole(name: string): string {
  return Object.prototype.hasOwnProperty.call(ROLE_PROMPTS, name)
    ? ROLE_PROMPTS[name]
    : DEFAULT_ROLE_PROMPT.replace("{name}", () => name);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getBvcModelIdentity(llm: ILLM): string {
  return JSON.stringify([
    llm.providerName,
    llm.uniqueId && llm.uniqueId !== "None" ? llm.uniqueId : undefined,
    llm.model,
    llm.title,
  ]);
}

/** Missing and ambiguous model choices fail before the first provider call. */
export function buildParticipants(
  models: ILLM[],
  mode: "council" | "bvc",
  overrides?: CouncilGuiConfig["roles"],
): CouncilAgent[] {
  if (!models.length) return [];
  const names = mode === "council" ? COUNCIL_DEFAULT_ROLES : BVC_DEFAULT_ROLES;
  if (!overrides) {
    return names.map((name, i) => ({
      name,
      systemPrompt: getPromptForRole(name),
      llm: models[i % models.length],
    }));
  }
  return overrides.map(({ name, modelTitle }) => {
    const llm = findModelByTitle(models, modelTitle);
    if (!llm) throw new Error("Unresolved model choice");
    return { name, systemPrompt: getPromptForRole(name), llm };
  });
}
