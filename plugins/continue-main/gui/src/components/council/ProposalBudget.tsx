import type { CouncilGuiConfig } from "core/commands/slash/built-in-legacy/planning/input";
import type { ChangeEvent } from "react";

type PlannerOptions = NonNullable<CouncilGuiConfig["bvcParams"]>;
export type PairObjective = NonNullable<PlannerOptions["pairwiseObjective"]>;
export type ProposalStrategy = "pairwise" | "first-valid";

const field =
  "bg-input text-input-foreground border-input-border focus:border-border-focus box-border mt-1 w-full min-w-0 cursor-pointer rounded border border-solid px-2 py-1.5 text-xs focus:outline-none";
const objectiveInfo: Record<PairObjective, string> = {
  calls: "Schedule comparisons to reduce the expected number of requests.",
  prompt: "Favor shorter inputs. Character counts only approximate token cost.",
  guarded:
    "With the same votes, including failures, uses no more comparisons than greedy at full budget. Under a lower cap, it certifies any result greedy could certify in time.",
  known:
    "Choose an order for this limit after counting valid plans. With the same votes, it retains every greedy decision and uses no more comparison slots. Rejected requests also use a slot.",
  coverage:
    "Try to reach a conclusive result under the cap. This uses a statistical model of possible votes.",
};

export function ProposalBudget({
  strategy,
  roles,
  cap,
  objective,
  onCap,
  onObjective,
  normalizeHeadings,
  onNormalizeHeadings,
}: {
  strategy: ProposalStrategy;
  roles: number;
  cap: number;
  objective: PairObjective;
  onCap: (value: number | undefined) => void;
  onObjective: (value: PairObjective) => void;
  normalizeHeadings: boolean;
  onNormalizeHeadings: (value: boolean) => void;
}) {
  const pairwise = strategy === "pairwise";
  const maximum = pairwise ? roles ** 2 : roles;
  const minimum = pairwise ? roles : 1;
  // At 2, 3 or 4 distinct candidates the fastest possible certificate
  // needs 1, 3 or 5 votes respectively, in addition to the proposals.
  const requiresReduction = pairwise && cap < roles + (2 * roles - 3);
  const slots = Math.max(0, cap - roles);
  const fullComparisons = roles * (roles - 1);
  const onChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const next = Number(e.target.value);
    if (next === maximum && objective === "coverage") onObjective("calls");
    onCap(next === maximum ? undefined : next);
  };

  return (
    <div className="text-description mb-3 flex min-w-0 flex-col gap-2 text-xs">
      <div className="flex min-w-0 flex-wrap gap-2">
        <label className="min-w-0 flex-[1_1_88px]">
          Call limit
          <select
            aria-label="Call limit"
            className={field}
            value={cap}
            onChange={onChange}
          >
            {Array.from({ length: maximum - minimum + 1 }, (_, idx) => {
              const value = maximum - idx;
              return (
                <option key={value} value={value}>
                  {value}
                  {idx === 0 ? " (full)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        {pairwise && (
          <label className="min-w-0 flex-[2_1_132px]">
            Schedule
            <select
              className={field}
              aria-label="Comparison schedule"
              value={objective}
              onChange={(e) => onObjective(e.target.value as PairObjective)}
            >
              <option value="calls">Fewer calls</option>
              <option value="known">Known limit</option>
              <option value="guarded">Guarded order</option>
              <option value="prompt">Shorter prompts</option>
              <option value="coverage" disabled={cap === maximum}>
                Decide under cap
              </option>
            </select>
          </label>
        )}
      </div>
      {pairwise && (
        <div className="text-2xs leading-relaxed" aria-live="polite">
          <div className="text-foreground mb-1 font-medium">
            {roles} proposals · {slots} of {fullComparisons} comparison slots
          </div>
          {objectiveInfo[objective]}
          {!requiresReduction && slots < fullComparisons && (
            <p className="text-description mb-0 mt-1">
              If the votes cannot settle the choice, no plan is returned. For
              all pairs in both orders, allow {maximum} calls.
            </p>
          )}
          {requiresReduction && (
            <div className="text-warning mt-1" role="status">
              With {roles} distinct plans, at least {3 * roles - 3} calls are
              needed. Only a smaller pool can finish under this cap.
            </div>
          )}
        </div>
      )}
      <label className="flex items-start gap-1.5 text-xs">
        <input
          className="mt-0.5 shrink-0"
          type="checkbox"
          checked={normalizeHeadings}
          onChange={(e) => onNormalizeHeadings(e.target.checked)}
        />
        <span>
          Fix shifted plan headings
          <span className="text-description text-2xs mt-0.5 block leading-relaxed">
            Accept a complete plan with all seven headings one level too deep.
            Saved discussions include the original replies.
          </span>
        </span>
      </label>
    </div>
  );
}
