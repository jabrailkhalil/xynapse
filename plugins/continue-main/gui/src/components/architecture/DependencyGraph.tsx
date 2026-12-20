import { useId, useLayoutEffect, useRef, useState } from "react";
import { CheckCircleIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { levels, type Step } from "./blueprint";

interface Link {
  from: number;
  to: number;
  path: string;
}

// Measure actual button boxes. Text, editor zoom and wrapping can all change
// the number of columns without changing the order of the dependency graph.
export function routeEdges(
  steps: Step[],
  boxes: DOMRect[],
  origin: DOMRect,
): Link[] {
  return steps.flatMap((step, to) =>
    step.after.map((index) => {
      const from = index - 1;
      const a = boxes[from],
        b = boxes[to];
      const x = Math.round(a.left + a.width / 2 - origin.left),
        y = Math.round(a.bottom - origin.top);
      const u = Math.round(b.left + b.width / 2 - origin.left),
        v = Math.round(b.top - origin.top);
      const mid = Math.round((y + v) / 2);
      // Long edges use the left gutter to avoid passing through a node.
      const viaSide = v - y > 46;
      const path = viaSide
        ? "M" +
          x +
          " " +
          y +
          " v4 Q" +
          x +
          " " +
          (y + 10) +
          " " +
          (x - 6) +
          " " +
          (y + 10) +
          " H9 Q3 " +
          (y + 10) +
          " 3 " +
          (y + 16) +
          " V" +
          (v - 16) +
          " Q3 " +
          (v - 10) +
          " 9 " +
          (v - 10) +
          " H" +
          (u - 6) +
          " Q" +
          u +
          " " +
          (v - 10) +
          " " +
          u +
          " " +
          (v - 4) +
          " V" +
          v
        : "M" +
          x +
          " " +
          y +
          " C" +
          x +
          " " +
          mid +
          " " +
          u +
          " " +
          mid +
          " " +
          u +
          " " +
          v;
      return { from, to, path };
    }),
  );
}

export function DependencyGraph({
  steps,
  active,
  select,
  checks,
}: {
  steps: Step[];
  active?: number;
  select: (index: number) => void;
  checks: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const nodeId = useId();
  const [paths, setPaths] = useState<Link[]>([]);
  const layers = levels(steps);
  const signature = JSON.stringify(steps.map((s) => s.after));
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !window.ResizeObserver) return;
    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>("[data-step]"),
    ).sort((a, b) => Number(a.dataset.step) - Number(b.dataset.step));
    const measure = () => {
      if (
        !root.isConnected ||
        !root.clientWidth ||
        buttons.length !== steps.length
      )
        return;
      const boxes = buttons.map((b) => b.getBoundingClientRect());
      setPaths(routeEdges(steps, boxes, root.getBoundingClientRect()));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    buttons.forEach((b) => observer.observe(b));
    measure();
    return () => observer.disconnect();
  }, [signature, checks]);
  return (
    <div ref={ref} className="arch-lanes">
      <svg className="xy-links" aria-hidden="true">
        {paths.map((l) => (
          <path
            key={l.from + "-" + l.to}
            d={l.path}
            data-lit={active === l.from || active === l.to}
          />
        ))}
      </svg>
      {Array.from({ length: Math.max(...layers) }, (_, k) => (
        <div
          key={k}
          className="arch-lane"
          data-split={layers.filter((l) => l === k + 1).length > 1}
        >
          {steps.map(
            (s, i) =>
              layers[i] === k + 1 && (
                <button
                  key={i}
                  type="button"
                  className="arch-node"
                  data-step={i}
                  aria-label={
                    "Этап " + (i + 1) + " " + (s.title || "Новый этап")
                  }
                  aria-describedby={[
                    nodeId + "-area-" + i,
                    s.after.length ? nodeId + "-after-" + i : "",
                    checks ? nodeId + "-check-" + i : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-pressed={i === active}
                  data-related={
                    active !== undefined &&
                    (steps[active]?.after.includes(i + 1) ||
                      s.after.includes(active + 1))
                  }
                  onClick={() => select(i)}
                >
                  <span className="xy-node-head">
                    <span className="arch-num">{i + 1}</span>
                    <small id={nodeId + "-area-" + i}>
                      {s.area || "Компонент"}
                    </small>
                    <ChevronRightIcon />
                  </span>
                  <span className="xy-node-title">
                    {s.title || "Новый этап"}
                  </span>
                  {s.after.length > 0 && (
                    <small id={nodeId + "-after-" + i}>
                      После {s.after.join(", ")}
                    </small>
                  )}
                  {checks && (
                    <span className="xy-node-test">
                      <CheckCircleIcon />
                      <span id={nodeId + "-check-" + i}>
                        {s.check || "Добавьте критерий"}
                      </span>
                    </span>
                  )}
                </button>
              ),
          )}
        </div>
      ))}
    </div>
  );
}
