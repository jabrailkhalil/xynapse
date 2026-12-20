import type { BrowserSerializedXynapseConfig, ModelDescription } from "core";
import { configurationProblem } from "../modelSelection/modelOptions";

const roles = ["chat", "edit", "apply", "summarize"] as const;

export interface PlannerModel {
  title: string;
  problem?: string;
}

/** The host resolves participants by title and rejects ambiguous matches.
 * Never send connection settings or the whole profile to the role picker.
 */
export function plannerModels(
  config: Pick<
    BrowserSerializedXynapseConfig,
    "selectedModelByRole" | "modelsByRole"
  > & {
    models?: ModelDescription[];
  },
): PlannerModel[] {
  const identities = new Map<string, string>();
  const choices = new Map<string, PlannerModel>();
  function add(model?: ModelDescription | null) {
    if (!model) return;
    const title = model.title?.trim() ? model.title : model.model;
    if (!title?.trim()) return;
    const identity = JSON.stringify([model.provider, model.model]);
    const previous = identities.get(title);
    if (!previous) {
      identities.set(title, identity);
      choices.set(title, { title, problem: configurationProblem(model) });
    } else if (previous !== identity) {
      choices.set(title, {
        title,
        problem: "Duplicate name. Rename in profile",
      });
    }
  }

  for (const role of roles) {
    add(config.selectedModelByRole?.[role]);
    const list = config.modelsByRole?.[role];
    if (Array.isArray(list)) list.forEach(add);
  }
  if (!config.modelsByRole && Array.isArray(config.models)) {
    for (const model of config.models) {
      if (
        !Array.isArray(model?.roles) ||
        roles.some((role) => model.roles?.includes(role))
      ) {
        add(model);
      }
    }
  }
  return [...choices.values()];
}
