/** The order is topological. Edges are one-based numbers as displayed to the user. */
export interface Step {
  title: string;
  area: string;
  after: number[];
  check: string;
}
export interface Approach {
  name: string;
  tradeoff: string;
}
export interface Blueprint {
  goal: string;
  risk: string;
  options: Approach[];
  steps: Step[];
}

export const roles = {
  engineer: [
    "Инженер",
    "Где нарушится контракт между компонентами? Проверь порядок внедрения и откат.",
  ],
  critic: [
    "Критик",
    "Найди самое опасное допущение и опиши наблюдаемый сценарий сбоя.",
  ],
  optimizer: [
    "Оптимизатор",
    "Как убрать лишний компонент или запрос? Предложи способ измерить экономию.",
  ],
  tester: [
    "Тестировщик",
    "Какой пограничный случай упущен? Предложи воспроизводимую приёмочную проверку.",
  ],
} as const;
export type Role = keyof typeof roles;
export type Reviews = Partial<Record<Role, string>>;
export const STEP_LIMIT = 12;
export const FIELD = 500;
export const TASK = 6000;

export class FormatError extends Error {}

function assert(value: unknown, detail: string): asserts value {
  if (!value) throw new FormatError(detail);
}
function object(v: unknown) {
  assert(
    v && typeof v === "object" && !Array.isArray(v),
    "Ожидается объект плана.",
  );
  return v as Record<string, unknown>;
}
function field(v: unknown, name: string) {
  assert(
    typeof v === "string" && v.trim() && v.trim().length <= FIELD,
    name + " — от 1 до " + FIELD + " символов.",
  );
  return v.trim();
}

/** Accept only explicit, complete plans. Never infer missing links or checks. */
export function validateBlueprint(input: unknown): Blueprint {
  const x = object(input);
  const goal = field(x.goal, "Цель"),
    risk = field(x.risk, "Риск");
  assert(
    Array.isArray(x.options) && x.options.length <= 4,
    "Допускается до четырёх вариантов.",
  );
  const options = x.options.map((raw) => {
    const o = object(raw);
    return {
      name: field(o.name, "Вариант"),
      tradeoff: field(o.tradeoff, "Компромисс"),
    };
  });
  assert(
    new Set(options.map((entry) => entry.name.toLowerCase())).size ===
      options.length,
    "Дайте вариантам разные названия.",
  );
  assert(
    Array.isArray(x.steps) &&
      x.steps.length >= 1 &&
      x.steps.length <= STEP_LIMIT,
    "Укажите от 1 до 12 этапов.",
  );
  const steps = x.steps.map((raw, i) => {
    const s = object(raw);
    const tag = "Этап " + (i + 1);
    assert(
      Array.isArray(s.after) &&
        s.after.every((n) => Number.isInteger(n) && n > 0 && n <= i) &&
        new Set(s.after).size === s.after.length,
      tag + " может зависеть только от предыдущих этапов.",
    );
    return {
      title: field(s.title, tag),
      area: field(s.area, "Компонент"),
      check: field(s.check, "Проверка"),
      after: (s.after as number[]).slice().sort((a, b) => a - b),
    };
  });
  return { goal, risk, options, steps };
}

export function parseBlueprint(raw: string): Blueprint {
  const text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]+?)\s*```$/i.exec(text);
  let input: unknown;
  try {
    input = JSON.parse(fenced?.[1] ?? text);
  } catch {
    throw new FormatError(
      "Не получен полный план в JSON. Сократите задачу или исправьте ответ вручную.",
    );
  }
  return validateBlueprint(input);
}

export function levels(steps: Step[]): number[] {
  const rows: number[] = [];
  for (const step of steps)
    rows.push(1 + Math.max(0, ...step.after.map((n) => rows[n - 1])));
  return rows;
}

// When a middle step disappears, keep its prerequisites on its dependents.
export function removeStep(steps: Step[], index: number): Step[] {
  const removed = steps[index];
  return steps
    .filter((_, k) => k !== index)
    .map((s) => ({
      ...s,
      after: [
        ...new Set(
          s.after
            .flatMap((n) => (n === index + 1 ? removed.after : [n]))
            .map((n) => (n > index + 1 ? n - 1 : n)),
        ),
      ].sort((a, b) => a - b),
    }));
}

export function planProblem(
  plan: Blueprint,
  selected?: number,
): string | undefined {
  try {
    validateBlueprint(plan);
  } catch (e) {
    return e instanceof FormatError ? e.message : "Проверьте этапы.";
  }
  if (
    plan.options.length &&
    (selected === undefined || !plan.options[selected])
  )
    return "Выберите архитектурный вариант.";
}

/** Advisory checks on the visible steps. They cannot establish semantic correctness. */
export function planningHints(steps: Step[]): string[] {
  const attention: number[] = [];
  const unclear: number[] = [];
  const repeated: number[] = [];
  const checks = new Set<string>();
  steps.forEach(({ title, check }, index) => {
    if (
      /(?:^|[^\p{L}])(?:удалить|удалени[ея]|отключить|отключени[ея]|стереть|сбросить|снести|перезаписать|drop|delete|disable|wipe|remove|overwrite)(?!\p{L})/iu.test(
        title,
      )
    )
      attention.push(index + 1);
    const normalized = check
      .toLowerCase()
      .trim()
      .replace(/[\s.!?]+$/g, "");
    if (!normalized) return;
    if (
      /^(?:Понимание |Проведение |Реализация |Изучение |Разработка )/i.test(
        normalized,
      ) ||
      /(?:без ошибок|прош[её]л все тесты|работает корректно|успешно (?:реализован|интегрирован)(?: в .*)?|работает как ожидалось|works (?:correctly|as expected)|tests pass)$/i.test(
        normalized,
      )
    )
      unclear.push(index + 1);
    if (checks.has(normalized)) repeated.push(index + 1);
    checks.add(normalized);
  });
  const result: string[] = [];
  if (attention.length)
    result.push(
      "Проверьте, разрешены ли удаление, сброс или отключение на этапах " +
        attention.join(", ") +
        ". Уточните, как вернуть прежнее состояние.",
    );
  if (unclear.length)
    result.push(
      "Уточните, что именно должно произойти при проверке этапов " +
        unclear.join(", ") +
        ".",
    );
  if (repeated.length)
    result.push(
      "Повторяется проверка из предыдущего этапа. Сверьте этапы " +
        repeated.join(", ") +
        ".",
    );
  return result;
}

export function markdown(
  task: string,
  plan: Blueprint,
  selected: number | undefined,
  notes: string,
  reviews: Reviews = {},
  context = "",
) {
  const issue = planProblem(plan, selected);
  if (!task.trim() || issue) throw new FormatError(issue || "Укажите задачу.");
  const { goal, risk, options, steps } = validateBlueprint(plan);
  const choice = selected === undefined ? undefined : options[selected];
  const lines = ["# План BVC", "", "## Задача", task.trim()];
  if (context.trim())
    lines.push("", "## Контекст и ограничения", context.trim());
  lines.push("", "## Цель", goal);
  if (choice)
    lines.push("", "## Архитектурное решение", choice.name, choice.tradeoff);
  lines.push("", "## Риск и ограничения", risk);
  if (notes.trim()) lines.push("", "## Уточнения автора", notes.trim());
  lines.push("", "## Этапы");
  steps.forEach((s, i) =>
    lines.push(
      "",
      "### " + (i + 1) + ". " + s.title,
      "- Компонент — " + s.area,
      "- Зависимости — " + (s.after.join(", ") || "нет"),
      "- Проверка — " + s.check,
    ),
  );
  for (const key of Object.keys(roles) as Role[]) {
    if (reviews[key])
      lines.push(
        "",
        "## Замечание для проверки · " + roles[key][0],
        reviews[key]!,
      );
  }
  return lines.join("\n");
}

export const exampleTask =
  "Добавить в Xynapse нового провайдера моделей с потоковыми ответами и отменой.";
export function example(): Blueprint {
  return {
    goal: "Подключать модели через один контракт, сохранив работу текущего чата.",
    risk: "Провайдер может продолжить выдачу после отмены. Проверить обрыв соединения в середине ответа.",
    options: [
      {
        name: "Адаптер внутри IDE",
        tradeoff:
          "Меньше задержка и простая установка. Обновление адаптера потребует выпуска расширения.",
      },
      {
        name: "Локальный шлюз",
        tradeoff:
          "Адаптеры обновляются отдельно. Понадобятся запуск и контроль дополнительного процесса.",
      },
    ],
    steps: [
      {
        title: "Описать события ответа и отмену",
        area: "Контракт адаптера",
        after: [],
        check: "Тестовый поток завершён ровно один раз.",
      },
      {
        title: "Подключить провайдера",
        area: "Транспорт",
        after: [1],
        check: "При отмене освобождается соединение.",
      },
      {
        title: "Показать выбор модели",
        area: "Настройки",
        after: [1],
        check: "Старые профили загружаются без изменений.",
      },
      {
        title: "Проверить поток целиком",
        area: "Чат",
        after: [2, 3],
        check: "Остановленный ответ не попадает в следующий запрос.",
      },
    ],
  };
}
