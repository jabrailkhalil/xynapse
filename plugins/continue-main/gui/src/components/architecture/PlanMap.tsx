import { useState, useRef, useEffect } from "react";
import {
  AdjustmentsHorizontalIcon,
  CheckCircleIcon,
  MapIcon,
  PlusIcon,
  ScaleIcon,
} from "@heroicons/react/24/outline";
import { DependencyGraph } from "./DependencyGraph";
import { Bounds, SavingMeter, ballotText } from "./VoteDisplay";
import { optionLabel, savings } from "./voteMetrics";
import {
  FIELD,
  STEP_LIMIT,
  removeStep,
  type Blueprint,
  type Step,
} from "./blueprint";
import type { Vote } from "./planning";

interface MapProps {
  plan: Blueprint;
  update: (next: Blueprint) => void;
}

export function StepMap({ plan, update }: MapProps) {
  const [active, setActive] = useState<number>();
  const [checks, setChecks] = useState(false);
  const editBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active !== undefined)
      editBox.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  const edit = (index: number, patch: Partial<Step>) =>
    update({
      ...plan,
      steps: plan.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });
  return (
    <section className="arch-block">
      <div className="arch-between">
        <h3 className="xy-heading">
          <MapIcon /> Карта работ{" "}
          <span className="xy-total">
            {plan.steps.length} / {STEP_LIMIT}
          </span>
        </h3>
        <button
          type="button"
          className="xy-view"
          aria-pressed={checks}
          onClick={() => setChecks((v) => !v)}
        >
          <CheckCircleIcon /> Проверки
        </button>
      </div>
      <p className="arch-muted">
        Выберите этап для правки. Связи показывают, что нужно закончить раньше.
      </p>
      <DependencyGraph
        steps={plan.steps}
        active={active}
        checks={checks}
        select={(i) => setActive(active === i ? undefined : i)}
      />
      {active !== undefined && plan.steps[active] && (
        <div className="arch-edit" ref={editBox}>
          <div className="arch-between">
            <b>Этап {active + 1}</b>
            <button type="button" onClick={() => setActive(undefined)}>
              Готово
            </button>
          </div>
          {(["title", "area", "check"] as const).map((key) => (
            <label key={key}>
              {
                {
                  title: "Что сделать",
                  area: "Компонент или файл",
                  check: "Как проверить",
                }[key]
              }
              <textarea
                rows={2}
                maxLength={FIELD}
                value={plan.steps[active][key]}
                onChange={(e) => edit(active, { [key]: e.target.value })}
              />
            </label>
          ))}
          {active > 0 && (
            <div className="arch-deps">
              <b>Требует завершения</b>
              {plan.steps.slice(0, active).map((s, i) => {
                const list = plan.steps[active].after;
                return (
                  <label key={i}>
                    <input
                      type="checkbox"
                      checked={list.includes(i + 1)}
                      onChange={(e) =>
                        edit(active, {
                          after: e.target.checked
                            ? [...list, i + 1].sort((a, b) => a - b)
                            : list.filter((x) => x !== i + 1),
                        })
                      }
                    />
                    <span>
                      {i + 1}. {s.title}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <button
            type="button"
            disabled={plan.steps.length === 1}
            onClick={() => {
              update({ ...plan, steps: removeStep(plan.steps, active) });
              setActive(undefined);
            }}
          >
            Удалить этап
          </button>
        </div>
      )}
      <button
        type="button"
        disabled={plan.steps.length >= STEP_LIMIT}
        onClick={() => {
          const i = plan.steps.length;
          update({
            ...plan,
            steps: [
              ...plan.steps,
              { title: "", area: "", check: "", after: [i] },
            ],
          });
          setActive(i);
        }}
      >
        <PlusIcon /> Добавить этап
      </button>
    </section>
  );
}

export function Decision({
  plan,
  update,
  selected,
  select,
  vote,
  cap,
  setCap,
  compare,
  canRun,
}: MapProps & {
  selected?: number;
  select: (index?: number) => void;
  vote?: Vote;
  cap: number;
  setCap: (n: number) => void;
  compare: () => void;
  canRun: boolean;
}) {
  const n = plan.options.length;
  const winner = vote?.decision.winner;
  const economy = vote && savings(vote);
  const verdict = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (vote) verdict.current?.scrollIntoView?.({ block: "nearest" });
  }, [vote]);

  return (
    <section className="arch-block">
      <h3 className="xy-heading">
        <ScaleIcon /> Выбор архитектуры{" "}
        <span className="xy-total">{n} / 4</span>
      </h3>
      {!n && (
        <p className="arch-muted">В плане нет развилки. Сравнения не нужны.</p>
      )}
      {plan.options.map((o, i) => (
        <div key={i} className="arch-option" data-chosen={selected === i}>
          <label className="arch-radio">
            <input
              type="radio"
              name="arch-option"
              checked={selected === i}
              onChange={() => select(i)}
            />
            <span>
              <b>
                <span className="xy-letter" aria-hidden="true">
                  {optionLabel(i)}
                </span>
                {o.name || "Вариант " + (i + 1)}
              </b>
              <small>{o.tradeoff}</small>
            </span>
          </label>
          <details
            ref={(node) => {
              if (node && !o.name && !o.tradeoff) node.open = true;
            }}
          >
            <summary>Изменить вариант {i + 1}</summary>
            {(["name", "tradeoff"] as const).map((k) => (
              <label key={k}>
                {k === "name" ? "Название" : "Преимущества и ограничения"}
                <textarea
                  rows={2}
                  value={o[k]}
                  maxLength={FIELD}
                  onChange={(e) =>
                    update({
                      ...plan,
                      options: plan.options.map((p, j) =>
                        i === j ? { ...p, [k]: e.target.value } : p,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              onClick={() =>
                update({
                  ...plan,
                  options: plan.options.filter((_, j) => i !== j),
                })
              }
            >
              Удалить вариант
            </button>
          </details>
        </div>
      ))}
      <div className="arch-actions">
        {n < 4 && (
          <button
            type="button"
            onClick={() =>
              update({
                ...plan,
                options: [...plan.options, { name: "", tradeoff: "" }],
              })
            }
          >
            <PlusIcon /> Вариант
          </button>
        )}
        {selected !== undefined && n > 1 && (
          <button type="button" onClick={() => select()}>
            Снять выбор
          </button>
        )}
      </div>
      {n > 1 && (
        <>
          <p className="arch-muted">
            Выбор не меняет этапы автоматически. Можно выбрать вручную или
            запросить голосование BVC. При равном счёте приоритет у первого из
            лидеров.
          </p>
          <div className="arch-actions">
            <label className="arch-budget">
              Лимит сравнений
              <select
                value={cap}
                onChange={(e) => setCap(Number(e.target.value))}
              >
                {Array.from({ length: n * (n - 1) }, (_, i) => (
                  <option value={i + 1} key={i}>
                    {i + 1 === n * (n - 1)
                      ? "До " + (i + 1) + " · автостоп"
                      : "До " + (i + 1)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="xy-compare"
              disabled={!canRun}
              onClick={compare}
            >
              <AdjustmentsHorizontalIcon />
              Сравнить в BVC
            </button>
          </div>
        </>
      )}
      {vote && (
        <div className="arch-verdict" ref={verdict} role="status">
          <div className="xy-eyebrow">
            {winner === undefined ? "Результат BVC" : "Решение BVC"}
          </div>
          <b className="xy-result">
            {winner === undefined
              ? "Единого решения нет. Выберите вариант вручную."
              : optionLabel(winner) + " · " + plan.options[winner].name}
          </b>
          {economy ? (
            <SavingMeter used={economy.used} full={economy.full} />
          ) : (
            <p>
              Использовано сравнений — {vote.ballots.length} из {vote.cap}. Для
              однозначного выбора ответов не хватило.
            </p>
          )}
          {economy && economy.saved > 0 && (
            <p className="arch-muted">
              Оставшиеся ответы уже не изменят победителя. Экономия рассчитана
              относительно проверки всех пар в обоих порядках.
            </p>
          )}
          {winner !== undefined && selected !== winner && (
            <button
              type="button"
              className="xy-compare"
              onClick={() => select(winner)}
            >
              <CheckCircleIcon /> Выбрать победителя
            </button>
          )}
          <details>
            <summary>Границы счёта и ответы</summary>
            <Bounds
              options={plan.options}
              bounds={vote.decision.bounds}
              winner={winner}
            />
            {vote.ballots.map((v, i) => (
              <div className="xy-log" key={i}>
                {i + 1}. {ballotText(v)}
              </div>
            ))}
          </details>
        </div>
      )}
    </section>
  );
}
