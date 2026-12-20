import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowPathIcon,
  ChevronDownIcon,
  XMarkIcon,
  CheckCircleIcon,
  PlayIcon,
} from "@heroicons/react/24/outline";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import record from "./study.record.json";
import { Bounds, SavingMeter, ballotText } from "./VoteDisplay";
import {
  aggregate,
  numberRu,
  optionLabel,
  prefixBounds,
  rate,
  type Run,
} from "./voteMetrics";

const cases = record.tasks;
const models = record.models;
const initial = cases.findIndex((t) => t.id === "audit");
const first = models.findIndex((m) => m.id === "yandex");
export const demoResult = models[first].cases[initial];

function Scenario({ index, run }: { index: number; run: Run }) {
  const scenario = cases[index],
    n = scenario.options.length;
  const [step, setStep] = useState(run.used);
  const [exhaustive, setExhaustive] = useState(false);
  const visible = exhaustive ? run.votes.length : step;
  const finished = step === run.used;
  const winner = finished && run.winner !== null ? run.winner : undefined;
  const bounds = prefixBounds(n, run.votes.slice(0, visible));
  const last = exhaustive ? undefined : run.votes[visible - 1];
  const change = (s: number) => {
    setExhaustive(false);
    setStep(s);
  };
  const bestOther =
    winner === undefined
      ? 0
      : Math.max(...bounds.filter((_, i) => i !== winner).map((b) => b.upper));
  return (
    <section className="xy-case">
      <h3>{scenario.task}</h3>
      <details className="xy-note">
        <summary>Условия и варианты</summary>
        <p>{scenario.context}</p>
        {scenario.options.map((o, i) => (
          <div key={i}>
            <b>
              {optionLabel(i)} · {o.name}
            </b>
            <p>{o.tradeoff}</p>
          </div>
        ))}
      </details>
      {run.winner !== null && (
        <SavingMeter full={run.votes.length} used={run.used} />
      )}
      <div className="xy-playline">
        {" "}
        <div className="xy-player">
          <button
            aria-label="Предыдущий шаг"
            type="button"
            disabled={!step}
            onClick={() => change(step - 1)}
          >
            <ArrowLeftIcon />
          </button>
          <input
            aria-label="Шаг сравнения"
            type="range"
            min={0}
            max={run.used}
            step={1}
            value={step}
            onChange={(e) => change(Number(e.target.value))}
          />
          <button
            type="button"
            aria-label="Следующий шаг"
            disabled={finished}
            onClick={() => change(step + 1)}
          >
            <ArrowRightIcon />
          </button>
        </div>
        <div className="arch-actions">
          <button type="button" onClick={() => change(finished ? 0 : run.used)}>
            {finished ? (
              <>
                <ArrowPathIcon />
                По шагам
              </>
            ) : (
              "К решению"
            )}
          </button>
          {finished && winner !== undefined && run.used < run.votes.length && (
            <button type="button" onClick={() => setExhaustive((v) => !v)}>
              {exhaustive
                ? "К остановке BVC"
                : "Проверить все " + run.votes.length}
            </button>
          )}
        </div>
      </div>
      <div className="xy-score-card">
        <div className="arch-between xy-eyebrow">
          <span>
            {exhaustive
              ? "Полный опрос"
              : finished
              ? "Остановка BVC"
              : "Сравнение " + step + " из " + run.used}
          </span>
          <span>
            {exhaustive
              ? "Все " + run.votes.length + " ответов"
              : last
              ? ballotText(last)
              : "До первого ответа"}
          </span>
        </div>
        <Bounds
          options={scenario.options}
          winner={winner}
          bounds={bounds}
          showTie={false}
        />
        <div aria-live="polite">
          {winner === undefined ? (
            <p>
              {finished
                ? "Не удалось определить лидера. Решение принимает автор."
                : step === 0
                ? "Счёт пока открыт. Нажмите стрелку вправо для первого сравнения."
                : "Лидер ещё может смениться. Нужен следующий ответ."}
            </p>
          ) : (
            <p className="xy-cert">
              <CheckCircleIcon aria-hidden="true" />
              <span>
                <b>
                  {optionLabel(winner)} · {scenario.options[winner].name}
                </b>
                {exhaustive
                  ? "Все ответы проверены. Итог тот же."
                  : bounds[winner].lower > bestOther
                  ? "У лидера уже " +
                    bounds[winner].lower +
                    ". У любого соперника максимум " +
                    bestOther +
                    "."
                  : "У соперников максимум " +
                    bestOther +
                    ". При равенстве выше вариант " +
                    optionLabel(winner) +
                    ", он раньше в списке."}
              </span>
            </p>
          )}
        </div>
      </div>
      <p className="arch-muted">
        Каждая пара сравнивается в обоих порядках. Победа даёт два балла, ничья
        даёт по одному. Когда оставшиеся ответы уже не могут сменить победителя,
        BVC останавливается.
      </p>
      <details className="xy-note">
        <summary>Ответы и токены</summary>
        {run.votes.map((vote, i) => (
          <div className="arch-between xy-log" key={i}>
            <span>
              {i + 1}. {ballotText(vote)}
            </span>
            <span>
              {i < run.used ? "BVC" : "Проверка"} · {numberRu(vote.tokens)} ток.
            </span>
          </div>
        ))}
      </details>
    </section>
  );
}

function Summary({
  runs,
  choose,
}: {
  runs: Run[];
  choose: (i: number) => void;
}) {
  const s = aggregate(runs);
  return (
    <section className="xy-case">
      <h3>Сколько запросов удалось пропустить</h3>
      <SavingMeter used={s.used} full={s.full} />
      <div className="xy-metrics">
        <div>
          <small>Совпали решения</small>
          <b>
            {s.matched} / {s.total}
          </b>
        </div>
        <div>
          <small>Сэкономлено токенов</small>
          <b>{numberRu(s.savedTokens)}</b>
        </div>
      </div>
      <p>
        На выбор из готовых вариантов ушло {numberRu(s.usedTokens)} токенов
        вместо {numberRu(s.allTokens)}. Расход снизился на{" "}
        {rate(s.savedTokens, s.allTokens)}%.
      </p>
      <p className="arch-muted">
        В тесте каждую пару проверили в обоих порядках. На одних и тех же
        ответах сопоставили полный опрос и BVC с лимитом от 2 до 12 сравнений.
        При равном счёте решает порядок вариантов. Случаев с ничьей за первое
        место — {s.ties} из {s.total}.
      </p>
      <div className="xy-rows">
        <div>
          <b>Задача</b>
          <span>BVC</span>
          <span>Все</span>
        </div>
        {runs.map((run, i) => (
          <button type="button" key={i} onClick={() => choose(i)}>
            <span>{cases[i].name}</span>
            <b>{run.used}</b>
            <span>{run.votes.length}</span>
          </button>
        ))}
      </div>
      <p className="arch-muted">
        Набор из 16 задач составлен для этой проверки. Здесь измерен расход на
        голосование. Создание вариантов, рецензии, написание и проверка кода в
        расчёт не входят.
      </p>
    </section>
  );
}

export function StudyReplay({ onClose }: { onClose?: () => void }) {
  const [model, setModel] = useState(first);
  const [selected, setSelected] = useState(initial);
  const [overview, setOverview] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const active = models[model];
  const show = (summary: boolean) => {
    setOverview(summary);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  return (
    <>
      <header>
        <div className="arch-between">
          <h2>
            <span className="xy-glyph">
              <PlayIcon />
            </span>
            Как работает BVC
          </h2>
          {onClose && (
            <button
              type="button"
              className="xy-close"
              aria-label="Закрыть демо"
              onClick={onClose}
            >
              <XMarkIcon />
            </button>
          )}
        </div>
        <div className="xy-tabs">
          <button
            type="button"
            aria-pressed={!overview}
            onClick={() => show(false)}
          >
            Пример
          </button>
          <button
            type="button"
            aria-pressed={overview}
            onClick={() => show(true)}
          >
            Все {cases.length} задач
          </button>
        </div>
      </header>
      <div className="arch-scroll" ref={scroll}>
        <div className="xy-filters">
          <label>
            Модель
            <span>
              <select
                aria-label="Модель в тесте"
                value={model}
                onChange={(e) => setModel(Number(e.target.value))}
              >
                {models.map((m, i) => (
                  <option key={m.id} value={i}>
                    {m.name}
                  </option>
                ))}
              </select>
              <ChevronDownIcon />
            </span>
          </label>
          {!overview && (
            <label>
              Сценарий
              <span>
                <select
                  aria-label="Сценарий"
                  value={selected}
                  onChange={(e) => setSelected(Number(e.target.value))}
                >
                  {cases.map((t, i) => (
                    <option key={t.id} value={i}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon />
              </span>
            </label>
          )}
        </div>
        {overview ? (
          <Summary
            runs={active.cases}
            choose={(i) => {
              setSelected(i);
              show(false);
            }}
          />
        ) : (
          <Scenario
            key={model + "-" + selected}
            index={selected}
            run={active.cases[selected]}
          />
        )}
      </div>
      <footer className="xy-replay-foot">
        <span className="xy-led" />
        Запись теста · {active.provider} · Без новых запросов
      </footer>
    </>
  );
}

function StudyModal({ dismiss }: { dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      className="arch-modal bvc-theme xy-replay"
      ref={ref}
      aria-label="Демонстрация BVC"
      onCancel={(e) => {
        // A replay can be opened above the planner. React propagates the
        // portal event through the parent dialog unless explicitly stopped.
        e.stopPropagation();
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <StudyReplay onClose={dismiss} />
    </dialog>,
    document.body,
  );
}

export function StudyButton({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setVisible(true)}
      >
        {children}
      </button>
      {visible && <StudyModal dismiss={() => setVisible(false)} />}
    </>
  );
}
