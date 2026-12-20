import {
  FolderOpenIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";
import { useContext, useMemo, useState } from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { useAppSelector } from "../../redux/hooks";
import { selectSelectedChatModel } from "../../redux/slices/configSlice";
import { XynapseResearchCard } from "./ResearchCard";
import {
  getLabModelKey,
  getLabModelLabel,
  XynapseCollectCoreRuntimeModels,
  type LabModelLike,
} from "./runtimeModels";
import {
  DEFAULT_CORE_RUN_STATE,
  createClientRunId,
  type LabRunState,
  type CoreRunMode,
} from "./runtimeEvents";

// Stable imports for existing views and integrations.
export { XynapseLabHistoryView } from "./LabHistory";
export { XynapseEnvironmentCard } from "./EnvironmentCard";
export { XynapseResearchCard } from "./ResearchCard";
export { buildPreviousDiscussion } from "./discussion";
export * from "./runtimeEvents";
export * from "./runtimeModels";

export type XynapseMode = "core" | "lab";

type XynapseModeTabsProps = {
  showOpenFolderAction?: boolean;
  mode?: XynapseMode;
  onModeChange?: (mode: XynapseMode) => void;
  coreModelKey?: string;
  onCoreModelKeyChange?: (key: string) => void;
  coreRunMode?: CoreRunMode;
  onCoreRunModeChange?: (mode: CoreRunMode) => void;
  coreRunState?: LabRunState;
};

type XynapseModeSwitcherProps = {
  mode: XynapseMode;
  onModeChange: (mode: XynapseMode) => void;
};

function ModeTabButton({
  active,
  label,
  description,
  title,
  onClick,
}: {
  active: boolean;
  label: string;
  description: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      aria-label={`${label}: ${description}`}
      className={`min-w-0 cursor-pointer border-x-0 border-b-2 border-t-0 border-solid bg-transparent px-3 py-2 text-left text-sm font-semibold transition focus:outline-none ${
        active
          ? "text-foreground border-violet-300"
          : "text-description hover:text-foreground border-transparent hover:border-violet-200/40"
      }`}
      onClick={onClick}
      title={title}
    >
      <span className="truncate">{label}</span>
    </button>
  );
}

function ModelDropdown({
  disabled,
  models,
  selectedKey,
  selectedModel,
  onChange,
}: {
  disabled: boolean;
  models: LabModelLike[];
  selectedKey: string;
  selectedModel: LabModelLike | undefined;
  onChange: (key: string) => void;
}) {
  return (
    <select
      className="text-foreground bg-input border-input-border box-border min-h-[34px] w-full rounded-lg border border-solid px-3 py-2 text-xs"
      disabled={disabled || !models.length}
      value={selectedKey}
      aria-label="Core runtime model"
      title={getLabModelLabel(selectedModel)}
      onChange={(event) => onChange(event.target.value)}
    >
      {models.length === 0 && (
        <option value="">No compatible chat models</option>
      )}
      {models.map((model) => (
        <option key={getLabModelKey(model)} value={getLabModelKey(model)}>
          {getLabModelLabel(model)} · {model.provider}
        </option>
      ))}
    </select>
  );
}

export function XynapseModeSwitcher({
  mode,
  onModeChange,
}: XynapseModeSwitcherProps) {
  return (
    <div className="border-x-0 border-b border-t-0 border-solid border-white/10">
      <div className="flex gap-2" role="tablist" aria-label="Xynapse area">
        <ModeTabButton
          active={mode === "core"}
          label="Xynapse Core"
          description="code runtime"
          title="Core writes and edits code in the opened workspace."
          onClick={() => onModeChange("core")}
        />
        <ModeTabButton
          active={mode === "lab"}
          label="Xynapse Lab"
          description="Council, BVC"
          title="Lab runs non-coding reasoning modes: Council, BVC, audit, comparison, and verification."
          onClick={() => onModeChange("lab")}
        />
      </div>
    </div>
  );
}

export function XynapseModeTabs(props: XynapseModeTabsProps) {
  const [localMode, setLocalMode] = useState<XynapseMode>("core");
  const mode = props.mode ?? localMode;
  const setMode = (nextMode: XynapseMode) => {
    if (props.mode === undefined) {
      setLocalMode(nextMode);
    }
    props.onModeChange?.(nextMode);
  };

  return (
    <div className="space-y-3">
      <XynapseModeSwitcher mode={mode} onModeChange={setMode} />
      {mode === "core" ? (
        <ClawSidecarCard
          modelKey={props.coreModelKey}
          onModelKeyChange={props.onCoreModelKeyChange}
          onRunModeChange={props.onCoreRunModeChange}
          runMode={props.coreRunMode}
          runState={props.coreRunState}
          showOpenFolderAction={props.showOpenFolderAction}
        />
      ) : (
        <XynapseResearchCard {...props} />
      )}
    </div>
  );
}

export function ClawSidecarCard({
  showOpenFolderAction,
  modelKey,
  onModelKeyChange,
  runMode,
  onRunModeChange,
  runState = DEFAULT_CORE_RUN_STATE,
}: {
  showOpenFolderAction?: boolean;
  modelKey?: string;
  onModelKeyChange?: (key: string) => void;
  runMode?: CoreRunMode;
  onRunModeChange?: (mode: CoreRunMode) => void;
  runState?: LabRunState;
} = {}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const coreSelectedModel = useAppSelector(selectSelectedChatModel);
  const config = useAppSelector((state) => state.config.config);
  const [localModelKey, setLocalModelKey] = useState<string>("");
  const [localRunMode, setLocalRunMode] =
    useState<CoreRunMode>("workspace-write");
  const activeModelKey = modelKey ?? localModelKey;
  const activeRunMode = runMode ?? localRunMode;
  const setActiveModelKey = onModelKeyChange ?? setLocalModelKey;
  const setActiveRunMode = onRunModeChange ?? setLocalRunMode;

  const models = useMemo(
    () => XynapseCollectCoreRuntimeModels(config, coreSelectedModel),
    [config, coreSelectedModel],
  );
  const selectedModel =
    models.find((model) => getLabModelKey(model) === activeModelKey) ??
    models[0];
  const selectedModelKey = getLabModelKey(selectedModel);
  const workspaceLocked = !!showOpenFolderAction;

  const runDoctor = () => {
    if (workspaceLocked) {
      return;
    }
    ideMessenger.post("xynapse/runtimeDoctor", { runId: createClientRunId() });
  };

  const stopRun = () => {
    if (runState.runId) {
      ideMessenger.post("xynapse/runtimeStop", { runId: runState.runId });
    }
  };

  return (
    <section
      className="text-foreground m-0 box-border min-w-0 max-w-full overflow-visible rounded-xl border border-solid border-violet-300/15 bg-[#101010] p-3"
      title="Xynapse Core is the coding runtime. It can inspect, plan, and edit files in the opened workspace."
    >
      <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 truncate text-base font-semibold">
              Xynapse Core
            </h3>
            <span className="rounded-full border border-solid border-emerald-300/20 bg-emerald-300/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.18em] text-emerald-200">
              coding runtime
            </span>
          </div>
        </div>
        <button
          type="button"
          className={`shrink-0 rounded-full border border-solid px-2 py-1 text-[10px] uppercase tracking-[0.16em] ${
            runState.status === "running"
              ? "cursor-pointer border-violet-300/30 bg-violet-300/15 text-violet-100"
              : "text-description border-white/10 bg-white/5"
          }`}
          disabled={runState.status !== "running"}
          onClick={stopRun}
          title={
            runState.status === "running"
              ? "Stop the running Core process"
              : "Core runtime state"
          }
        >
          {runState.status === "running" ? "running - stop" : runState.status}
        </button>
      </div>

      {showOpenFolderAction ? (
        <button
          type="button"
          className="hover:bg-violet-300/16 mb-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-solid border-violet-300/20 bg-[#191322] px-3 py-2 text-sm font-medium text-violet-50 transition focus:bg-[#241a31] focus:outline-none"
          onClick={() => ideMessenger.post("openFolder", undefined)}
          title="Open a workspace folder. Core and Lab will use the same project root."
        >
          <FolderOpenIcon className="h-4 w-4" />
          Open project folder
        </button>
      ) : null}

      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.18em] text-violet-100/70">
        Core model
      </label>
      <ModelDropdown
        disabled={
          workspaceLocked ||
          runState.status === "running" ||
          models.length === 0
        }
        models={models}
        onChange={setActiveModelKey}
        selectedKey={selectedModelKey}
        selectedModel={selectedModel}
      />

      <div className="my-3 grid grid-cols-3 gap-2">
        <button
          type="button"
          className={`rounded-lg border border-solid px-3 py-2 text-left text-xs ${
            activeRunMode === "plan"
              ? "border-violet-300/35 bg-violet-300/15 text-violet-50"
              : "text-description border-white/10 bg-black/30"
          } disabled:text-description disabled:bg-black/30 disabled:opacity-60`}
          disabled={workspaceLocked || runState.status === "running"}
          onClick={() => setActiveRunMode("plan")}
          title="Plan mode: inspect and propose a plan without editing files."
        >
          Plan
          <div className="mt-0.5 opacity-70">no edits</div>
        </button>
        <button
          type="button"
          className={`rounded-lg border border-solid px-3 py-2 text-left text-xs ${
            activeRunMode === "workspace-write"
              ? "border-violet-300/35 bg-violet-300/15 text-violet-50"
              : "text-description border-white/10 bg-black/30"
          } disabled:text-description disabled:bg-black/30 disabled:opacity-60`}
          disabled={workspaceLocked || runState.status === "running"}
          onClick={() => setActiveRunMode("workspace-write")}
          title="Edit mode: allow file changes inside the opened workspace."
        >
          Edit
          <div className="mt-0.5 opacity-70">workspace</div>
        </button>
        <button
          type="button"
          className={`rounded-lg border border-solid px-3 py-2 text-left text-xs ${
            activeRunMode === "danger-full-access"
              ? "border-red-300/35 bg-[#281316] text-red-50"
              : "text-description border-white/10 bg-black/30"
          } disabled:text-description disabled:bg-black/30 disabled:opacity-60`}
          disabled={workspaceLocked || runState.status === "running"}
          onClick={() => setActiveRunMode("danger-full-access")}
          title="Full mode: all runtime tools, including shell commands. Requires explicit confirmation before run."
        >
          Full
          <div className="mt-0.5 opacity-70">run commands</div>
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="text-foreground disabled:text-description flex cursor-pointer items-center gap-1.5 rounded-lg border border-solid border-white/10 bg-white/5 px-3 py-2 text-xs transition hover:bg-white/10 disabled:cursor-not-allowed disabled:bg-white/5 disabled:opacity-60"
          disabled={workspaceLocked || runState.status === "running"}
          onClick={runDoctor}
          title="Run runtime diagnostics for the opened workspace"
        >
          <WrenchScrewdriverIcon className="h-3.5 w-3.5" />
          Diagnostics
        </button>
        {runState.status === "running" ? (
          <button
            type="button"
            className="rounded-lg border border-solid border-red-300/20 bg-red-300/10 px-3 py-2 text-xs font-medium text-red-100"
            onClick={stopRun}
            title="Stop the running Core process"
          >
            Stop
          </button>
        ) : null}
      </div>
    </section>
  );
}
