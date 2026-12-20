import {
  FormatError,
  TASK,
  validateBlueprint,
  type Blueprint,
} from "./blueprint";
import type { Brief } from "./planning";

// No model outputs beyond the editable map, previous versions, ballots, or approval.
const FORMAT = "xynapse.bvc.plan/1";
export const MAX_BYTES = 256 * 1024;
export const NOTES_LIMIT = 1500;

interface SavedPlan {
  brief: Brief;
  plan: Blueprint;
  notes: string;
  selected?: number;
}

export function exportPlan({ brief, plan, notes, selected }: SavedPlan) {
  return JSON.stringify(
    {
      format: FORMAT,
      task: brief.task,
      context: brief.context,
      plan: validateBlueprint(plan),
      notes,
      selected,
    },
    null,
    2,
  );
}

export function importPlan(text: string): SavedPlan {
  let obj: unknown;
  try {
    obj = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new FormatError(
      "Не удалось прочитать карту. Выберите JSON, сохранённый в режиме «План BVC».",
    );
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    throw new FormatError("Ожидается файл карты BVC.");
  const { format, task, context, plan, notes, selected } = obj as Record<
    string,
    unknown
  >;
  if (format !== FORMAT) throw new FormatError("Ожидается карта BVC версии 1.");
  if (
    typeof task !== "string" ||
    !task.trim() ||
    task.length > TASK ||
    typeof context !== "string" ||
    context.length > TASK ||
    typeof notes !== "string" ||
    notes.length > NOTES_LIMIT
  )
    throw new FormatError("Проверьте текст задачи, контекст и уточнения.");
  const parsed = validateBlueprint(plan);
  if (
    selected !== undefined &&
    (typeof selected !== "number" ||
      !Number.isInteger(selected) ||
      selected < 0 ||
      selected >= parsed.options.length)
  )
    throw new FormatError("В карте указан несуществующий вариант.");
  return { brief: { task, context }, plan: parsed, notes, selected };
}
