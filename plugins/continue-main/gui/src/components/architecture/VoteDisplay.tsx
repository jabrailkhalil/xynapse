import { CheckCircleIcon, BoltIcon } from "@heroicons/react/24/outline";
import type { BvcScoreBound } from "../../../../packages/bvc/src/pairwise";
import type { Approach } from "./blueprint";
import { comparisons, optionLabel, priorityMatters, rate } from "./voteMetrics";

export function SavingMeter({ used, full }: { used: number; full: number }) {
  const saved = full - used;
  return (
    <div className="xy-saving">
      <div className="xy-saving-head">
        <span>
          <b>{used}</b>
          <span> из {comparisons(full)}</span>
        </span>
        {saved > 0 && (
          <strong>
            <BoltIcon aria-hidden="true" />−{rate(saved, full)}%
          </strong>
        )}
      </div>
      <div className="xy-ticks" aria-hidden="true">
        {full > 12 ? (
          <>
            <i data-used="true" style={{ flex: used }} />
            {saved > 0 && <i style={{ flex: saved }} />}
          </>
        ) : (
          Array.from({ length: full }, (_, i) => (
            <i key={i} data-used={i < used} />
          ))
        )}
      </div>
      <div className="xy-key">
        <span>Выполнено · {used}</span>
        <span>{saved > 0 ? "Пропущено · " + saved : "Полный опрос"}</span>
      </div>
    </div>
  );
}

export function Bounds({
  options,
  bounds,
  winner,
  showTie = true,
}: {
  options: Approach[];
  bounds: BvcScoreBound[];
  winner?: number;
  showTie?: boolean;
}) {
  const max = 4 * (options.length - 1);
  return (
    <div className="xy-bounds">
      {bounds.map(({ lower, upper }, i) => (
        <div className="xy-score" key={i} data-leader={winner === i}>
          <span className="xy-letter">{optionLabel(i)}</span>
          <span className="xy-score-body">
            <span>
              {options[i].name}
              {winner === i && <CheckCircleIcon aria-label="Лидер" />}
            </span>
            <span className="xy-track" aria-hidden="true">
              <i style={{ width: (100 * upper) / max + "%" }} />
              <i style={{ width: (100 * lower) / max + "%" }} />
            </span>
          </span>
          <b>{lower === upper ? lower : lower + "–" + upper}</b>
        </div>
      ))}
      <div className="xy-key">
        <span>Набрано</span>
        <span>Можно набрать</span>
      </div>
      {showTie && winner !== undefined && priorityMatters(bounds, winner) && (
        <p className="arch-muted">
          Возможна ничья. При равном счёте побеждает первый из лидеров в
          исходном списке.
        </p>
      )}
    </div>
  );
}

export function ballotText({
  left,
  right,
  verdict,
}: {
  left: number;
  right: number;
  verdict: string;
}) {
  const label =
    verdict === "TIE"
      ? "ничья"
      : verdict === "unknown"
      ? "нет ответа"
      : optionLabel(verdict === "A" ? left : right);
  return optionLabel(left) + " / " + optionLabel(right) + " → " + label;
}
