export type RuntimePromptRequest =
  | string
  | {
      prompt?: string;
      model?: string;
      modelTitle?: string;
      provider?: string;
      permissionMode?: RuntimePermissionMode;
      planMode?: boolean;
      runId?: string;
      surface?: "core" | "lab";
      workspaceDir?: string;
      sessionId?: string;
      previousDiscussion?: string;
      runtimeRules?: string;
      allowedTools?: string;
    };

export type RuntimeDoctorRequest =
  | { runId?: string; workspaceDir?: string }
  | undefined;
export type EnvironmentOpenRequest =
  | {
      action?:
        | "status"
        | "update"
        | "install"
        | "startServer"
        | "startClient"
        | "sendInput"
        | "stopServer"
        | "stop";
      runId?: string;
      workspaceDir?: string;
      input?: string;
      environmentProvider?: string;
      provider?: string;
      environmentModel?: string;
      environmentModelTitle?: string;
      permissionMode?:
        | "default"
        | "plan"
        | "acceptEdits"
        | "dontAsk"
        | "bypassPermissions";
    }
  | undefined;
export type EnvironmentOpenResponse = {
  ok: boolean;
  message?: string;
  cwd?: string;
  permissionMode?: string;
  runId?: string;
  upstreamRoot?: string;
  upstreamCommit?: string;
  upstreamDirty?: boolean;
  uvInstalled?: boolean;
  python314Installed?: boolean;
  fccInstalled?: boolean;
  clientInstalled?: boolean;
  serverRunning?: boolean;
  serverRunId?: string;
  clientRunning?: boolean;
  clientRunId?: string;
  supportedProviders?: string[];
  environmentHome?: string;
  environmentEnvPath?: string;
  projectStateRoot?: string;
  environmentProvider?: string;
  environmentProviderLabel?: string;
  environmentModel?: string;
  environmentSourceLabel?: string;
  environmentCredentialEnv?: string;
  environmentApiKeyConfigured?: boolean;
  environmentBaseUrl?: string;
};

export type RuntimePermissionMode =
  | "read-only"
  | "workspace-write"
  | "danger-full-access";

export type RuntimeRunPlan = {
  model: string;
  env: Record<string, string>;
  label: string;
};

export type CoreConversationTurn = {
  timestamp: string;
  user: string;
  assistant: string;
  exitCode: number | null;
  model?: string;
  permissionMode?: RuntimePermissionMode;
  planMode?: boolean;
};

export type RuntimeCheckpointRestoreRequest = {
  runId?: string;
  sessionId?: string;
  workspaceDir?: string;
};

export type RuntimeCheckpointRestoreResult = {
  action: "restored" | "continue" | "cancel";
  message?: string;
};

export type LabHistoryRequest = { workspaceDir?: string } | undefined;

export type LabHistoryItem = {
  id: string;
  title: string;
  kind: string;
  task: string;
  model?: string;
  exitCode?: number | null;
  incomplete?: boolean;
  route?: string;
  createdAt?: string;
  updatedAt?: string;
  reportRelPath: string;
  planRelPath?: string;
  corePrompt?: string;
  summary?: string;
};

export type LabHistoryResponse = {
  items: LabHistoryItem[];
  error?: string;
};

export type LabArtifactRequest =
  | {
      workspaceDir?: string;
      relPath?: string;
    }
  | undefined;

type RuntimeEvent = {
  runId: string;
  kind: "start" | "chunk" | "end" | "error";
  stream?: "stdout" | "stderr" | "system";
  text?: string;
  title?: string;
  cwd?: string;
  command?: string;
  exitCode?: number | null;
};

type RuntimeEventTarget = {
  webviewProtocol?: {
    send(
      channel: "xynapse/labRunEvent" | "xynapse/environmentEvent",
      event: RuntimeEvent,
    ): unknown;
  };
};

export function sendLabRunEvent(
  sidebar: RuntimeEventTarget,
  event: RuntimeEvent & { model?: string },
) {
  sidebar.webviewProtocol?.send("xynapse/labRunEvent", event);
}

export function sendEnvironmentEvent(
  sidebar: RuntimeEventTarget,
  event: RuntimeEvent,
) {
  sidebar.webviewProtocol?.send("xynapse/environmentEvent", event);
}
