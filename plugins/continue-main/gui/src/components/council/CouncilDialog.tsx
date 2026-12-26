import {
  DIFFICULTY_BUDGET,
  DIFFICULTY_LABELS,
  type Difficulty,
} from "core/commands/slash/built-in-legacy/planning/input";
import { useId, useMemo, useState } from "react";
import { useAppSelector } from "../../redux/hooks";
import BVCSettingsDialog, {
  loadBVCParams,
  type BVCParams,
} from "../bvc/BVCSettingsDialog";
import {
  ProposalBudget,
  type PairObjective,
  type ProposalStrategy,
} from "./ProposalBudget";
import { Button } from "../ui";
import { PlannerRoles } from "./PlannerRoles";
import { plannerModels } from "./plannerModels";

export interface CouncilRoleConfig {
  name: string;
  modelTitle: string;
}

export interface CouncilConfig {
  difficulty: Difficulty;
  task: string;
  roles: CouncilRoleConfig[];
  saveDiscussion: boolean;
  bvcParams?:
    | (BVCParams & { mode?: "council" })
    | {
        mode: "pairwise";
        pairwiseObjective?: PairObjective;
        maxCalls?: number;
        normalizeProposalHeadings?: boolean;
      }
    | {
        mode: "first-valid";
        maxCalls?: number;
        normalizeProposalHeadings?: boolean;
      };
}

const COUNCIL_DEFAULT_ROLES: string[] = [
  "PM",
  "Architect",
  "Developer",
  "Reviewer",
];

const BVC_DEFAULT_ROLES: string[] = [
  "Architect",
  "Developer",
  "Reviewer",
  "Tester",
];

const levels: Difficulty[] = ["easy", "medium", "hard"];
const councilDepth: Record<Difficulty, string> = {
  easy: "no critique",
  medium: "1 critique round",
  hard: "2 critique rounds",
};

function callBudget(count: number) {
  return `up to ${count} ${count === 1 ? "call" : "calls"}`;
}

interface CouncilDialogProps {
  mode?: "council" | "bvc";
  previewOnly?: boolean;
  onClose: () => void;
  onSubmit: (config: CouncilConfig) => void;
}

function CouncilDialog({
  mode = "council",
  previewOnly = false,
  onClose,
  onSubmit,
}: CouncilDialogProps) {
  const isBvc = mode === "bvc";
  const taskField = useId();
  const budgetField = useId();
  const config = useAppSelector((state) => state.config.config);

  const allModels = useMemo(() => plannerModels(config), [config]);
  const defaultModelTitle = allModels[0]?.title ?? "";

  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [critique, setCritique] = useState(loadBVCParams);
  const [task, setTask] = useState("");
  const [roles, setRoles] = useState<CouncilRoleConfig[]>(
    (isBvc ? BVC_DEFAULT_ROLES : COUNCIL_DEFAULT_ROLES).map((name) => ({
      name,
      modelTitle: defaultModelTitle,
    })),
  );
  const [saveDiscussion, setSaveDiscussion] = useState(!previewOnly);
  const [strategy, setStrategy] = useState<ProposalStrategy | undefined>();
  const [objective, setObjective] = useState<PairObjective>("calls");
  const [customCap, setCustomCap] = useState<number>();
  const [normalizeHeadings, setNormalizeHeadings] = useState(false);
  const [editingSettings, setEditingSettings] = useState(false);
  const pairwise = strategy === "pairwise";
  const maximum = pairwise ? roles.length ** 2 : roles.length;
  const cap = customCap ?? maximum;
  const resolvedRoles = roles.map((role) => ({
    ...role,
    modelTitle: role.modelTitle || defaultModelTitle,
  }));
  const maxRoles = pairwise ? Math.min(4, customCap ?? 4) : 8;
  const problems = new Set<string>();
  for (const role of resolvedRoles) {
    const model = allModels.find((m) => m.title === role.modelTitle);
    if (!model) problems.add("Choose an available model for every role");
    else if (model.problem) problems.add(model.problem);
  }
  const canRun = !!task.trim() && !problems.size && roles.length <= maxRoles;

  const resetBudget = () => {
    setCustomCap(undefined);
    setObjective("calls");
  };

  const handleSubmit = () => {
    if (!canRun) return;
    const budget = {
      ...(cap === maximum ? {} : { maxCalls: cap }),
      ...(normalizeHeadings ? { normalizeProposalHeadings: true } : {}),
    };
    const bvcParams: CouncilConfig["bvcParams"] = isBvc
      ? strategy === "first-valid"
        ? { mode: strategy, ...budget }
        : pairwise
          ? {
              mode: "pairwise",
              ...budget,
              ...(objective !== "calls"
                ? { pairwiseObjective: objective }
                : {}),
            }
          : { ...critique, mode: "council" }
      : undefined;
    onSubmit({
      difficulty,
      task: task.trim(),
      roles: resolvedRoles,
      saveDiscussion: !previewOnly && saveDiscussion,
      ...(bvcParams ? { bvcParams } : {}),
    });
  };

  if (editingSettings)
    return (
      <BVCSettingsDialog
        onClose={() => {
          setCritique(loadBVCParams());
          setEditingSettings(false);
        }}
      />
    );
  return (
    <div className="box-border flex max-h-[85vh] min-h-0 min-w-0 max-w-full flex-col">
      <h2 className="text-foreground m-0 shrink-0 px-10 py-3 text-center text-sm font-semibold uppercase tracking-widest">
        {isBvc ? "BVC" : "Council"}
      </h2>
      <div className="min-h-0 overflow-y-auto px-3">
        <div className="mb-2.5 min-w-0">
          <label
            htmlFor={taskField}
            className="text-description text-2xs mb-1 block uppercase tracking-wider"
          >
            {isBvc ? "Task to Plan" : "Task"}
          </label>
          <textarea
            id={taskField}
            aria-label={isBvc ? "Task to Plan" : "Task"}
            className="bg-input text-input-foreground border-input-border placeholder:text-input-placeholder focus:border-border-focus box-border w-full max-w-full rounded border border-solid p-2 text-xs leading-relaxed focus:outline-none"
            rows={2}
            placeholder={
              isBvc
                ? "Describe the change and attach relevant files or selected code..."
                : "Describe the task for discussion..."
            }
            value={task}
            onChange={(e) => setTask(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                (e.ctrlKey || e.metaKey)
              ) {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />
        </div>

        <div className="mb-2.5 min-w-0">
          <label
            htmlFor={budgetField}
            className="text-description text-2xs mb-1 block uppercase tracking-wider"
          >
            {isBvc ? "Planning Budget" : "Discussion Depth"}
          </label>
          <select
            id={budgetField}
            className="bg-input text-input-foreground border-input-border focus:border-border-focus box-border w-full max-w-full cursor-pointer rounded border border-solid px-2 py-1.5 text-xs focus:outline-none"
            aria-label={isBvc ? "Planning Budget" : "Discussion Depth"}
            value={strategy ?? difficulty}
            onChange={(e) => {
              const value = e.target.value;
              resetBudget();
              setStrategy(
                value === "pairwise" || value === "first-valid"
                  ? value
                  : undefined,
              );
              if (value === "easy" || value === "medium" || value === "hard")
                setDifficulty(value);
            }}
          >
            {levels.map((level) => {
              const detail = isBvc
                ? callBudget(
                    roles.length * DIFFICULTY_BUDGET[level] + critique.bRes,
                  )
                : councilDepth[level];
              return (
                <option key={level} value={level}>
                  {`${DIFFICULTY_LABELS[level]} (${detail})`}
                </option>
              );
            })}
            {isBvc && (
              <option value="first-valid">
                First eligible (
                {callBudget(strategy === "first-valid" ? cap : roles.length)})
              </option>
            )}
            {isBvc && (
              <option value="pairwise" disabled={roles.length > 4}>
                {roles.length > 4
                  ? "Pairwise (remove roles to use 2–4)"
                  : `Pairwise (${callBudget(
                      pairwise ? cap : roles.length ** 2,
                    )})`}
              </option>
            )}
          </select>
        </div>

        {isBvc && (
          <div className="border-input-border bg-input/50 text-2xs text-description mb-2.5 rounded border border-solid p-2 leading-relaxed">
            {strategy === "first-valid"
              ? "Try roles in order and return the first complete, well-formed plan. This skips voting and code tests."
              : pairwise
                ? "Each role proposes a plan. The first model compares pairs. A plan is selected only when the remaining votes cannot change the winner. Code tests are separate."
                : "Roles propose changes, discuss disagreements within budget and produce a plan for testing."}
            {!strategy && (
              <button
                type="button"
                className="text-link mt-1 block cursor-pointer border-0 bg-transparent p-0 text-xs underline"
                onClick={() => setEditingSettings(true)}
              >
                Critique settings
              </button>
            )}
          </div>
        )}
        {strategy && (
          <ProposalBudget
            strategy={strategy}
            roles={roles.length}
            cap={cap}
            objective={objective}
            onObjective={setObjective}
            onCap={setCustomCap}
            normalizeHeadings={normalizeHeadings}
            onNormalizeHeadings={setNormalizeHeadings}
          />
        )}

        <PlannerRoles
          roles={resolvedRoles}
          models={allModels}
          maxRoles={maxRoles}
          onChange={(next) => {
            if (
              roles.length !== next.length &&
              strategy &&
              customCap !== undefined
            ) {
              // Removing or adding a role must never silently raise a user's cap.
              const nextMaximum = pairwise ? next.length ** 2 : next.length;
              const nextCap = Math.min(customCap, nextMaximum);
              setCustomCap(nextCap);
              if (nextCap === nextMaximum && objective === "coverage")
                setObjective("calls");
            }
            setRoles(next);
          }}
        />

        {pairwise && roles.length === maxRoles && maxRoles < 4 && (
          <p className="text-description text-2xs mb-2">
            Raise the call limit before adding another role.
          </p>
        )}

        {/* Save discussion checkbox */}
        {previewOnly ? (
          <p className="text-description text-2xs mb-3">
            Preview only. A completed plan opens in a temporary tab. No project
            files are written. To save a plan, run the command in Edit or Full
            mode in the main chat.
          </p>
        ) : (
          <div className="mb-3">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={saveDiscussion}
                onChange={(e) => setSaveDiscussion(e.target.checked)}
                className="accent-primary h-3 w-3 cursor-pointer"
              />
              <span className="text-description text-2xs">Save discussion</span>
            </label>
            <p className="text-description text-2xs mb-0 mt-1 break-words">
              With an open workspace, a completed run can save {mode}-plan.md
              {saveDiscussion ? ` and ${mode}-discussion.md` : ""}. Existing
              files are kept.
            </p>
          </div>
        )}

        {problems.size > 0 && (
          <p role="alert" className="text-warning text-2xs mb-1 break-words">
            {allModels.length
              ? [...problems].join(". ") + "."
              : "Add a chat model in Settings to begin."}
          </p>
        )}
      </div>
      <div className="border-input-border flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-x-0 border-b-0 border-t border-solid px-3 py-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={handleSubmit}
          disabled={!canRun}
        >
          Run
        </Button>
      </div>
    </div>
  );
}

export default CouncilDialog;
