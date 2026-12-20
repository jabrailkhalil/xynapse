import {
  ArrowPathIcon,
  CheckIcon,
  CommandLineIcon,
  WrenchScrewdriverIcon,
} from "@heroicons/react/24/outline";
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { useWebviewListener } from "../../hooks/useWebviewListener";
import { useAppSelector } from "../../redux/hooks";
import { selectSelectedChatModel } from "../../redux/slices/configSlice";
import type { ToIdeFromWebviewProtocol } from "core/protocol/ideWebview";
import {
  collectLabModels,
  getEnvironmentProviderId,
  getLabModelKey,
  getLabModelLabel,
  isEnvironmentCompatibleModel,
} from "./runtimeModels";
import {
  createClientRunId,
  reduceRuntimeEvent,
  type LabRunState,
} from "./runtimeEvents";

type EnvironmentOpenResult =
  ToIdeFromWebviewProtocol["xynapse/openEnvironment"][1];

type EnvironmentPermissionChoice =
  | "default"
  | "plan"
  | "acceptEdits"
  | "dontAsk"
  | "bypassPermissions";

const ENVIRONMENT_PERMISSION_OPTIONS: Array<{
  value: EnvironmentPermissionChoice;
  label: string;
  description: string;
}> = [
  {
    value: "default",
    label: "Default",
    description: "Use the upstream client's normal permission prompts",
  },
  {
    value: "plan",
    label: "Plan",
    description: "Plan first, do not edit until approved",
  },
  {
    value: "acceptEdits",
    label: "Accept edits",
    description: "Allow file edits after the client's own checks",
  },
  {
    value: "dontAsk",
    label: "Don't ask",
    description: "Let the upstream client avoid repeated prompts",
  },
  {
    value: "bypassPermissions",
    label: "Bypass",
    description: "Bypass upstream permission checks",
  },
];

function getStoredEnvironmentPermissionChoice(): EnvironmentPermissionChoice {
  const stored = localStorage.getItem("xynapse.environmentPermissionMode");
  return ENVIRONMENT_PERMISSION_OPTIONS.some(
    (option) => option.value === stored,
  )
    ? (stored as EnvironmentPermissionChoice)
    : "default";
}

function EnvironmentActionButton({
  icon,
  label,
  title,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="text-description hover:text-foreground inline-flex min-h-[34px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-solid border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium transition hover:bg-white/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function XynapseEnvironmentCard({
  showOpenFolderAction,
}: {
  showOpenFolderAction?: boolean;
}) {
  const ideMessenger = useContext(IdeMessengerContext);
  const selectedChatModel = useAppSelector(selectSelectedChatModel);
  const config = useAppSelector((state) => state.config.config);
  const [permissionChoice, setPermissionChoice] =
    useState<EnvironmentPermissionChoice>(getStoredEnvironmentPermissionChoice);
  const [environmentModelKey, setEnvironmentModelKey] = useState(
    () => localStorage.getItem("xynapse.environmentModelKey") ?? "",
  );
  const [status, setStatus] = useState<EnvironmentOpenResult | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [terminalRunId, setTerminalRunId] = useState<string | null>(null);
  const [runState, setRunState] = useState<LabRunState>({
    status: "idle",
    title: "Environment task output",
    output: [],
  });
  const workspaceDir =
    ((window as any).workspacePaths?.[0] as string | undefined) ?? undefined;

  const environmentModels = useMemo(
    () => collectLabModels(config, selectedChatModel),
    [config, selectedChatModel],
  );
  const selectedEnvironmentModel =
    environmentModels.find(
      (model) => getLabModelKey(model) === environmentModelKey,
    ) ??
    environmentModels.find(isEnvironmentCompatibleModel) ??
    environmentModels[0] ??
    null;
  const selectedEnvironmentProvider = getEnvironmentProviderId(
    selectedEnvironmentModel,
  );
  const isSelectedEnvironmentCompatible = isEnvironmentCompatibleModel(
    selectedEnvironmentModel,
  );

  useEffect(() => {
    if (!selectedEnvironmentModel) {
      return;
    }
    const key = getLabModelKey(selectedEnvironmentModel);
    if (key && key !== environmentModelKey) {
      setEnvironmentModelKey(key);
      localStorage.setItem("xynapse.environmentModelKey", key);
    }
  }, [environmentModelKey, selectedEnvironmentModel]);

  const selectedPermission = ENVIRONMENT_PERMISSION_OPTIONS.find(
    (option) => option.value === permissionChoice,
  );
  const setupTaskRunning = runState.status === "running";

  const requestEnvironment = useCallback(
    async (
      action:
        | "status"
        | "update"
        | "install"
        | "startServer"
        | "startClient"
        | "stopServer"
        | "stop",
      extra?: { runId?: string; silent?: boolean },
    ) => {
      if (
        showOpenFolderAction &&
        (action === "startServer" || action === "startClient")
      ) {
        setStatus({ ok: false, message: "Open a project folder first." });
        return null;
      }

      if (
        (action === "startServer" || action === "startClient") &&
        !isSelectedEnvironmentCompatible
      ) {
        setStatus({
          ok: false,
          message:
            "The selected Xynapse model is not supported by Environment. Choose a Yandex-backed Xynapse model or a model backed by OpenRouter, DeepSeek, Kimi, Fireworks, Z.ai, NVIDIA NIM, Wafer, OpenCode, LM Studio, llama.cpp, or Ollama.",
        });
        return null;
      }

      const runId = extra?.runId ?? createClientRunId();
      if (!extra?.silent) {
        setBusyAction(action);
      }
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          ideMessenger.request("xynapse/openEnvironment", {
            action,
            runId,
            workspaceDir,
            permissionMode: permissionChoice,
            environmentProvider: selectedEnvironmentModel?.provider,
            environmentModel: selectedEnvironmentModel?.model,
            environmentModelTitle: selectedEnvironmentModel?.title,
          }),
          new Promise<{
            status: "error";
            error: string;
          }>((resolve) => {
            timeoutId = setTimeout(
              () =>
                resolve({
                  status: "error",
                  error:
                    "Environment did not respond. Try Reload Window and open it again.",
                }),
              12_000,
            );
          }),
        ]);
        if (response.status === "success") {
          setStatus((previous) =>
            action === "status"
              ? response.content
              : { ...previous, ...response.content },
          );
          if (response.content.clientRunning && response.content.clientRunId) {
            setTerminalRunId(response.content.clientRunId);
          } else if (
            action === "status" ||
            (action === "stop" && response.content.ok)
          ) {
            setTerminalRunId(null);
          }
          return response.content;
        } else {
          setStatus({
            ok: false,
            message: response.error,
          });
        }
      } catch (error) {
        setStatus({
          ok: false,
          message:
            error instanceof Error
              ? error.message
              : "Could not open Environment.",
        });
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        if (!extra?.silent) {
          setBusyAction(null);
        }
      }
      return null;
    },
    [
      ideMessenger,
      isSelectedEnvironmentCompatible,
      permissionChoice,
      selectedEnvironmentModel,
      showOpenFolderAction,
      workspaceDir,
    ],
  );

  useEffect(() => {
    void requestEnvironment("status");
  }, [requestEnvironment]);

  useEffect(() => {
    if (!status?.serverRunning && !status?.clientRunning) {
      return;
    }
    const interval = setInterval(() => {
      void requestEnvironment("status", { silent: true });
    }, 5_000);
    return () => clearInterval(interval);
  }, [requestEnvironment, status?.clientRunning, status?.serverRunning]);

  useWebviewListener(
    "xynapse/environmentEvent",
    async (event) => {
      setRunState((previous) =>
        reduceRuntimeEvent(previous, event, "Environment task output"),
      );
    },
    [],
  );

  useEffect(() => {
    if (runState.status !== "done" && runState.status !== "error") {
      return;
    }
    const timeout = setTimeout(() => {
      void requestEnvironment("status", { silent: true });
    }, 250);
    return () => clearTimeout(timeout);
  }, [requestEnvironment, runState.runId, runState.status]);

  const outputText =
    runState.output.length > 0
      ? runState.output.map((chunk) => chunk.text).join("")
      : "No Environment task output yet. Install/update logs appear here. Coding sessions open in the IDE Terminal panel.";

  const startCodingSession = async () => {
    const response = await requestEnvironment("startClient");
    if (response?.ok && (response.clientRunId || response.runId)) {
      setTerminalRunId(response.clientRunId ?? response.runId ?? null);
    }
  };

  const stopActiveEnvironment = async () => {
    const runId =
      terminalRunId ??
      status?.clientRunId ??
      (runState.status === "running" ? runState.runId : undefined);
    if (!runId) {
      return;
    }
    const response = await requestEnvironment("stop", { runId });
    if (response?.ok && runId === terminalRunId) {
      setTerminalRunId(null);
    }
  };

  const stopEnvironmentProxy = async () => {
    await requestEnvironment("stopServer", {
      runId: status?.serverRunId,
    });
  };

  return (
    <div className="flex flex-1 flex-col overflow-auto overflow-x-hidden px-2 pb-3">
      <section className="my-3 rounded-2xl border border-solid border-violet-300/15 bg-[#0b0a0d] p-4 shadow-[0_18px_48px_rgba(0,0,0,0.24)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <CommandLineIcon className="h-5 w-5 text-violet-100" />
              <h2 className="text-foreground m-0 text-base font-semibold">
                Environment
              </h2>
              <span className="rounded-full border border-solid border-violet-300/20 bg-violet-300/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-violet-100">
                Upstream
              </span>
            </div>
            <p className="text-description m-0 mt-2 text-sm leading-6">
              Uses a Xynapse-managed upstream checkout stored in the current
              Xynapse data profile. The opened project only receives
              .xynapse/environment state; coding sessions run in the IDE
              terminal with the project as the working directory.
            </p>
          </div>
        </div>

        {showOpenFolderAction ? (
          <div className="mt-4 rounded-xl border border-solid border-amber-300/20 bg-amber-300/10 p-3 text-xs leading-5 text-amber-100">
            Open a project folder before starting Environment.
          </div>
        ) : null}

        <div className="mt-4 grid grid-cols-1 gap-3">
          <div className="rounded-xl border border-solid border-white/10 bg-[#08080a] p-3">
            <div className="text-description text-[11px] font-semibold uppercase tracking-[0.16em]">
              Xynapse model
            </div>
            <select
              aria-label="Environment model"
              className="text-foreground mt-2 w-full rounded-lg border border-solid border-white/10 bg-[#08080a] px-3 py-2 text-sm outline-none"
              value={getLabModelKey(selectedEnvironmentModel)}
              disabled={busyAction !== null || environmentModels.length === 0}
              onChange={(event) => {
                setEnvironmentModelKey(event.target.value);
                localStorage.setItem(
                  "xynapse.environmentModelKey",
                  event.target.value,
                );
              }}
            >
              {environmentModels.map((model) => {
                const key = getLabModelKey(model);
                const provider = getEnvironmentProviderId(model);
                return (
                  <option key={key} value={key}>
                    {getLabModelLabel(model)}
                    {provider ? ` - ${provider}` : " - Core/Lab only"}
                  </option>
                );
              })}
            </select>
            <div className="text-description mt-2 grid grid-cols-1 gap-1 text-xs leading-5">
              <div>
                Selected:{" "}
                {selectedEnvironmentModel
                  ? getLabModelLabel(selectedEnvironmentModel)
                  : "no Xynapse model"}
              </div>
              <div>
                Environment route:{" "}
                {selectedEnvironmentProvider ?? "not supported by Environment"}
              </div>
              <div>
                Active upstream model:{" "}
                {status?.environmentModel ?? "will be prepared on start"}
              </div>
            </div>
            {!isSelectedEnvironmentCompatible ? (
              <div className="mt-2 rounded-lg border border-solid border-amber-300/20 bg-amber-300/10 p-2 text-[11px] leading-5 text-amber-100">
                This model remains available in Core/Lab. Environment can only
                run Yandex models through Xynapse Bridge or providers supported
                directly by the upstream free-claude-code runtime.
              </div>
            ) : (
              <div className="text-description mt-2 text-[11px] leading-5">
                The upstream session will use this Xynapse model and its saved
                Xynapse key; there is no separate Environment key picker.
              </div>
            )}
          </div>

          <label className="block">
            <span className="text-description text-[11px] font-semibold uppercase tracking-[0.16em]">
              Client permission mode
            </span>
            <select
              aria-label="Environment model"
              className="text-foreground mt-1 w-full rounded-lg border border-solid border-white/10 bg-[#08080a] px-3 py-2 text-sm outline-none"
              value={permissionChoice}
              disabled={busyAction !== null}
              onChange={(event) => {
                const value = event.target.value as EnvironmentPermissionChoice;
                setPermissionChoice(value);
                localStorage.setItem(
                  "xynapse.environmentPermissionMode",
                  value,
                );
              }}
            >
              {ENVIRONMENT_PERMISSION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {selectedPermission ? (
              <span className="text-description mt-1 block text-xs">
                {selectedPermission.description}
              </span>
            ) : null}
          </label>
        </div>

        <div className="mt-4 rounded-xl border border-solid border-white/10 bg-[#08080a] p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-100">
                Upstream status
              </div>
              <p className="text-description m-0 mt-2 text-xs leading-5">
                {status?.message ??
                  (busyAction
                    ? "Working..."
                    : "Checking upstream Environment status.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <EnvironmentActionButton
                icon={<ArrowPathIcon className="h-3.5 w-3.5" />}
                label="Refresh"
                title="Refresh Environment status."
                disabled={busyAction !== null}
                onClick={() => void requestEnvironment("status")}
              />
              <EnvironmentActionButton
                icon={<ArrowPathIcon className="h-3.5 w-3.5" />}
                label="Update upstream"
                title="Pull the clean upstream checkout and reinstall the tool when uv is available."
                disabled={busyAction !== null || setupTaskRunning}
                onClick={() => void requestEnvironment("update")}
              />
              <EnvironmentActionButton
                icon={<WrenchScrewdriverIcon className="h-3.5 w-3.5" />}
                label="Install runtime"
                title="Install uv/Python 3.14 and the upstream commands."
                disabled={busyAction !== null || setupTaskRunning}
                onClick={() => void requestEnvironment("install")}
              />
            </div>
          </div>
          <div className="text-description mt-3 grid grid-cols-1 gap-2 text-[11px]">
            {status?.environmentHome ? (
              <div className="truncate">
                Environment home: {status.environmentHome}
              </div>
            ) : null}
            {status?.upstreamRoot ? (
              <div className="truncate">Checkout: {status.upstreamRoot}</div>
            ) : null}
            {status?.projectStateRoot ? (
              <div className="truncate">
                Workspace state: {status.projectStateRoot}
              </div>
            ) : null}
            {status?.environmentEnvPath ? (
              <div className="truncate">
                Env file: {status.environmentEnvPath}
              </div>
            ) : null}
            {status?.upstreamCommit ? (
              <div>
                Commit: {status.upstreamCommit}
                {status.upstreamDirty ? " (local changes)" : ""}
              </div>
            ) : null}
            <div>
              uv:{" "}
              {status
                ? status.uvInstalled
                  ? "installed"
                  : "missing"
                : "checking"}
              {" | "}Python 3.14:{" "}
              {status
                ? status.python314Installed
                  ? "installed"
                  : "missing"
                : "checking"}
              {" | "}upstream commands:{" "}
              {status
                ? status.fccInstalled
                  ? "installed"
                  : "missing"
                : "checking"}
            </div>
            <div>
              Client command:{" "}
              {status
                ? status.clientInstalled
                  ? "installed"
                  : "missing"
                : "checking"}
            </div>
            {status?.supportedProviders?.length ? (
              <div>
                Providers from upstream: {status.supportedProviders.join(", ")}.
                Core-only providers stay in Core/Lab unless upstream adds them.
              </div>
            ) : null}
            <div>
              Proxy server:{" "}
              {status
                ? status.serverRunning
                  ? "running"
                  : "stopped"
                : "checking"}
              {" | "}Coding terminal:{" "}
              {status ? (status.clientRunning ? "open" : "closed") : "checking"}
            </div>
            {status?.environmentProviderLabel ? (
              <div>
                Saved route: {status.environmentProviderLabel}
                {status.environmentCredentialEnv
                  ? ` | ${status.environmentCredentialEnv}: ${
                      status.environmentApiKeyConfigured
                        ? "configured"
                        : "missing"
                    }`
                  : " | local endpoint"}
              </div>
            ) : null}
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-solid border-white/10 bg-[#08080a] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-100">
                Coding session
              </div>
              <p className="text-description m-0 mt-1 text-xs leading-5">
                Start a coding session in the real IDE terminal. The proxy
                server starts in the background automatically.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <EnvironmentActionButton
                icon={<CommandLineIcon className="h-3.5 w-3.5" />}
                label={status?.serverRunning ? "Restart proxy" : "Start proxy"}
                title="Start the upstream local proxy server in the background."
                disabled={
                  busyAction !== null ||
                  setupTaskRunning ||
                  showOpenFolderAction ||
                  !isSelectedEnvironmentCompatible
                }
                onClick={() => void requestEnvironment("startServer")}
              />
              <EnvironmentActionButton
                icon={<CheckIcon className="h-3.5 w-3.5" />}
                label="Stop proxy"
                title="Stop the background Environment proxy server."
                disabled={
                  busyAction !== null ||
                  setupTaskRunning ||
                  !status?.serverRunning
                }
                onClick={() => void stopEnvironmentProxy()}
              />
              <EnvironmentActionButton
                icon={<CommandLineIcon className="h-3.5 w-3.5" />}
                label={
                  status?.clientRunning
                    ? "Terminal open"
                    : "Open terminal session"
                }
                title="Start an interactive upstream code session in the IDE terminal."
                disabled={
                  busyAction !== null ||
                  setupTaskRunning ||
                  showOpenFolderAction ||
                  status?.clientRunning ||
                  !isSelectedEnvironmentCompatible
                }
                onClick={() => void startCodingSession()}
              />
              <EnvironmentActionButton
                icon={<CheckIcon className="h-3.5 w-3.5" />}
                label={
                  terminalRunId || status?.clientRunning
                    ? "Close terminal"
                    : "Stop task"
                }
                title="Stop the active Environment terminal or task process."
                disabled={
                  busyAction !== null ||
                  (!terminalRunId &&
                    !status?.clientRunning &&
                    (!runState.runId || runState.status !== "running"))
                }
                onClick={() => void stopActiveEnvironment()}
              />
            </div>
          </div>
          <pre
            aria-label="Environment task output"
            className="mt-3 max-h-64 min-h-[120px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-solid border-white/10 bg-black/45 p-3 font-mono text-[11px] leading-5 text-zinc-200"
          >
            {outputText}
          </pre>
          <div className="text-description mt-2 text-[11px] leading-5">
            This panel only shows setup/update output. The coding session uses
            the native Terminal panel, so prompts, arrows, Backspace, Esc, and
            Ctrl+C work normally.
          </div>
        </div>
      </section>
    </div>
  );
}
