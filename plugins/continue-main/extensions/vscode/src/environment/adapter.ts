import { PublicError } from "../../../../core/util/publicError";
import { normalizeEnvironmentClientPermissionMode } from "../runtime/prompts";
import type {
  EnvironmentOpenRequest,
  EnvironmentOpenResponse,
} from "../runtime/protocol";
import { ENVIRONMENT_SUPPORTED_PROVIDERS } from "../runtime/providers";
import { createLabRunId } from "../runtime/runLifecycle";
import type {
  configureEnvironment,
  getEnvironmentConfigStatus,
} from "./configuration";
import { planClient, planPty } from "./launch";
import type { EnvironmentLocation } from "./paths";
import type { inspectEnvironment, inspectInstallation } from "./probes";
import { EnvironmentSessions, type ProcessPorts } from "./sessions";

export interface EnvironmentPorts extends ProcessPorts {
  resolve(request: EnvironmentOpenRequest): EnvironmentLocation;
  ensureDirectory(path: string): void;
  inspect: typeof inspectEnvironment;
  installation: typeof inspectInstallation;
  status: typeof getEnvironmentConfigStatus;
  configure(
    request: EnvironmentOpenRequest,
    signal: AbortSignal,
  ): ReturnType<typeof configureEnvironment>;
}

type PendingLaunch = {
  runId: string;
  serverRunId: string;
  controller: AbortController;
};

// ConfigHandler can still be waiting for initialization when the user stops.
// Release the launch slot even if that dependency never settles. The writer
// checks the same signal again immediately before committing a profile.
async function waitForLaunch<T>(task: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(new PublicError("Environment launch cancelled."));
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([task, cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function validateRequest(request: EnvironmentOpenRequest) {
  if (request === undefined) return;
  const valid = (field: unknown) =>
    field === undefined ||
    (typeof field === "string" && !/[\x00\r\n]/.test(field));
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    !valid(request.workspaceDir) ||
    !valid(request.runId) ||
    (request.runId !== undefined && !request.runId.trim()) ||
    (request.input !== undefined && typeof request.input !== "string")
  ) {
    throw new PublicError("Invalid Environment request.");
  }
}

export class EnvironmentAdapter {
  private readonly lifetime = new AbortController();
  readonly sessions: EnvironmentSessions;
  // The upstream checkout and saved profile are shared across workspaces.
  private pending?: PendingLaunch;

  constructor(private readonly ports: EnvironmentPorts) {
    this.sessions = new EnvironmentSessions(ports);
  }

  get signal() {
    return this.lifetime.signal;
  }

  dispose() {
    this.lifetime.abort();
    this.pending?.controller.abort();
    this.sessions.dispose();
  }

  async open(
    request?: EnvironmentOpenRequest,
  ): Promise<EnvironmentOpenResponse> {
    try {
      this.signal.throwIfAborted();
      validateRequest(request);
      return await this.dispatch(request);
    } catch (error) {
      // PTY, YAML and provider exceptions can contain environment values.
      const message =
        error instanceof PublicError
          ? error.message
          : error instanceof Error && error.name === "AbortError"
          ? "Environment launch cancelled."
          : "Could not complete the Environment request. Check the installation and model configuration.";
      return {
        ok: false,
        message,
        runId: typeof request?.runId === "string" ? request.runId : undefined,
      };
    }
  }

  private cancelPending(action: "stop" | "stopServer", id?: string) {
    const pending = this.pending;
    if (!pending) return;
    if (
      id &&
      id !== pending.serverRunId &&
      (action !== "stop" || id !== pending.runId)
    )
      return;
    this.pending = undefined;
    pending.controller.abort();
    return {
      ok: true,
      runId: pending.runId,
      message: "Environment launch cancelled.",
    };
  }

  private async dispatch(
    request: EnvironmentOpenRequest,
  ): Promise<EnvironmentOpenResponse> {
    const action = request?.action ?? "status";
    const runId = request?.runId ?? createLabRunId();
    const location = this.ports.resolve(request);
    const { root, cwd, paths } = location;
    const state = () => ({
      ...this.ports.status(),
      ...this.sessions.status(root),
    });

    if (action === "sendInput") {
      return {
        ...this.sessions.input(request?.runId, request?.input),
        ...paths,
      };
    }
    if (action === "stop" || action === "stopServer") {
      const result =
        this.cancelPending(action, request?.runId) ??
        (action === "stopServer"
          ? this.sessions.stopServer(root, request?.runId)
          : this.sessions.stop(request?.runId));
      return { ...result, ...paths, ...state() };
    }

    const common = { runId, upstreamRoot: root, ...paths };
    if (action === "install" || action === "update") {
      if (action === "update" && location.exists && location.error)
        return { ...common, ok: false, message: location.error };
      const plan = planPty(action, location, runId);
      const existing = this.sessions.reuse(plan);
      if (existing)
        return { ...common, ...existing, ...this.sessions.status(root) };
      this.checkAvailable();
      if (action === "update" && !location.exists)
        this.ports.ensureDirectory(location.parent);
      else this.sessions.stopServer(root);
      return {
        ...common,
        ...this.sessions.startPty(plan),
        ...this.sessions.status(root),
      };
    }

    if (location.error) {
      return {
        ...common,
        ok: false,
        cwd,
        message: location.error,
        supportedProviders: ENVIRONMENT_SUPPORTED_PROVIDERS,
        ...state(),
      };
    }

    if (action === "status") {
      const inspection = await this.ports.inspect(root, this.signal);
      const status = state();
      const bridge = status.environmentSourceLabel?.includes("Xynapse Bridge");
      return {
        ...common,
        ok: true,
        cwd,
        message: bridge
          ? "Environment is linked to the clean upstream checkout. Xynapse Bridge is configured and will start with the next proxy or coding session."
          : "Environment is linked to the clean upstream checkout. Use Install runtime, then Start coding session.",
        permissionMode: normalizeEnvironmentClientPermissionMode(request),
        supportedProviders: ENVIRONMENT_SUPPORTED_PROVIDERS,
        ...inspection,
        ...status,
      };
    }
    if (action !== "startServer" && action !== "startClient")
      throw new PublicError("Unknown Environment action.");
    if (action === "startClient" && !cwd)
      return {
        ...common,
        ok: false,
        message: "Open a project folder first.",
        ...state(),
      };

    const client =
      action === "startClient" && cwd
        ? planClient({ ...location, cwd }, request, runId)
        : undefined;
    const server = planPty(
      "server",
      location,
      client ? runId + "-server" : runId,
    );
    const existing = this.sessions.reuse(client ?? server);
    if (existing) return { ...common, ...existing, ...state() };
    if (client) this.sessions.reuse(server); // Refuse an ID owned by a different kind of session.
    this.checkAvailable();
    const controller = new AbortController();
    this.pending = { runId, serverRunId: server.runId, controller };
    const failure = (message: string) => ({
      ...common,
      ok: false,
      cwd: client?.cwd ?? root,
      message,
      ...state(),
    });
    try {
      const { signal } = controller;
      const installed = await waitForLaunch(
        this.ports.installation(signal),
        signal,
      );
      signal.throwIfAborted();
      if (client && !installed.clientInstalled) {
        return failure(
          "Environment client is not installed or is incomplete. Run Install runtime first, then start a session.",
        );
      }
      if (!installed.fccInstalled) {
        return failure(
          client
            ? "Environment runtime is not installed or is incomplete. Run Install runtime first, then start a session."
            : "Environment runtime is not installed or is incomplete. Run Install runtime first, then start the server.",
        );
      }
      const configured = await waitForLaunch(
        this.ports.configure(request, signal),
        signal,
      );
      signal.throwIfAborted();
      if (!configured.ok) return failure(configured.message);
      if (paths.projectStateRoot)
        this.ports.ensureDirectory(paths.projectStateRoot);
      const summary = this.ports.status(configured.managed);
      this.sessions.stopServer(root);
      let result = this.sessions.startPty(server, configured.managed);
      if (client) {
        try {
          result = this.sessions.startClient(client, configured.managed);
        } catch (error) {
          this.sessions.stopServer(root, server.runId);
          throw error;
        }
      }
      return {
        ...common,
        ...result,
        ...summary,
        ...this.sessions.status(root),
      };
    } finally {
      if (this.pending?.controller === controller) this.pending = undefined;
    }
  }

  private checkAvailable() {
    if (this.pending || this.sessions.taskRunning()) {
      throw new PublicError("An Environment operation is already in progress.");
    }
  }
}
