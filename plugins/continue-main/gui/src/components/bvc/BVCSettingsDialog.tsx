import { useId, useState } from "react";
import { Button } from "../ui";

export interface BVCParams {
  tauVote: number;
  tauCrit: number;
  tauCovBase: number;
  kMax: number;
  bRes: number;
}

const DEFAULTS: BVCParams = {
  tauVote: 0.3,
  tauCrit: 0.7,
  tauCovBase: 0.5,
  kMax: 2,
  bRes: 1,
};

const STORAGE_KEY = "bvc-settings";

export function loadBVCParams(): BVCParams {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const bounded = (
        key: keyof BVCParams,
        min: number,
        max: number,
        integer = false,
      ) => {
        const value = parsed?.[key];
        return typeof value === "number" &&
          Number.isFinite(value) &&
          value >= min &&
          value <= max &&
          (!integer || Number.isInteger(value))
          ? value
          : DEFAULTS[key];
      };
      const tauVote = bounded("tauVote", 0, 1);
      return {
        tauVote,
        tauCrit: Math.max(tauVote, bounded("tauCrit", 0, 1)),
        tauCovBase: bounded("tauCovBase", 0, 1),
        kMax: bounded("kMax", 0, 5, true),
        bRes: bounded("bRes", 1, 10, true),
      };
    }
  } catch {}
  return { ...DEFAULTS };
}

function saveBVCParams(params: BVCParams) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
}

interface ParamRowProps {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  isInteger?: boolean;
}

function ParamRow({
  label,
  hint,
  value,
  min,
  max,
  step,
  onChange,
  isInteger,
}: ParamRowProps) {
  const id = useId();
  return (
    <div className="mb-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <label htmlFor={id} className="text-foreground text-2xs font-medium">
          {label}
        </label>
        <span className="text-description text-2xs font-mono">
          {isInteger ? value : value.toFixed(2)}
        </span>
      </div>
      <input
        id={id}
        type="range"
        className="accent-primary mx-0 mt-0.5 h-1 w-full min-w-0 max-w-full cursor-pointer"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <p className="text-description-muted mt-0.5 text-[9px] leading-tight">
        {hint}
      </p>
    </div>
  );
}

interface BVCSettingsDialogProps {
  onClose: () => void;
}

function BVCSettingsDialog({ onClose }: BVCSettingsDialogProps) {
  const [params, setParams] = useState<BVCParams>(loadBVCParams);
  const [storageFailed, setStorageFailed] = useState(false);
  const valid = params.tauCrit >= params.tauVote;

  const update = (key: keyof BVCParams, value: number) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    if (!valid) return;
    try {
      saveBVCParams(params);
    } catch {
      setStorageFailed(true);
      return;
    }
    onClose();
  };

  const handleReset = () => {
    setParams({ ...DEFAULTS });
  };

  return (
    <div className="box-border max-h-[85vh] min-w-0 max-w-full overflow-y-auto px-3 pt-2">
      <h2 className="text-foreground mb-3 text-center text-sm font-semibold uppercase tracking-widest">
        Critique settings
      </h2>

      <ParamRow
        label="τ_vote — Voting Threshold"
        hint="Consider critique above this level of disagreement."
        value={params.tauVote}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => update("tauVote", v)}
      />

      <ParamRow
        label="τ_crit — Critical Threshold"
        hint="Scales the expected gain from critique. Keep this at or above the voting threshold."
        value={params.tauCrit}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => update("tauCrit", v)}
      />

      <ParamRow
        label="τ_cov — Missing Decision Limit"
        hint="Skip critique if the fraction of missing decisions exceeds this value."
        value={params.tauCovBase}
        min={0}
        max={1}
        step={0.05}
        onChange={(v) => update("tauCovBase", v)}
      />

      <ParamRow
        label="K_max — Max Critique Rounds"
        hint="Maximum number of cross-critique rounds"
        value={params.kMax}
        min={0}
        max={5}
        step={1}
        onChange={(v) => update("kMax", v)}
        isInteger
      />

      <ParamRow
        label="B_res — Additional Calls"
        hint="Increase the level budget. One call is reserved for the final plan."
        value={params.bRes}
        min={1}
        max={10}
        step={1}
        onChange={(v) => update("bRes", v)}
        isInteger
      />

      {!valid && (
        <p role="alert" className="text-error text-xs">
          The critical threshold must be at least the voting threshold.
        </p>
      )}
      {storageFailed && (
        <p role="alert" className="text-error text-xs">
          The settings could not be stored in this window.
        </p>
      )}
      <div className="bg-background sticky bottom-0 mt-1 flex min-w-0 flex-wrap items-center justify-between gap-1">
        <Button type="button" variant="outline" size="sm" onClick={handleReset}>
          Reset
        </Button>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!valid}
            onClick={handleSave}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

export default BVCSettingsDialog;
