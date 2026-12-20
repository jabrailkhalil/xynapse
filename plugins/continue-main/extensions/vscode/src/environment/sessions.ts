import { PublicError } from "../../../../core/util/publicError";
import { stripAnsiForEnvironment } from "../runtime/output";
import type {
  EnvironmentOpenResponse,
  sendEnvironmentEvent,
} from "../runtime/protocol";
import type { ClientLaunch, PtyLaunch } from "./launch";

export interface EnvironmentPty {
  write(input: string): void;
  kill(): void;
  onData(listener: (chunk: string) => void): void;
  onExit(listener: (event: { exitCode?: number }) => void): void;
}

export interface EnvironmentTerminal {
  show(preserveFocus: boolean): void;
  sendText(command: string, addNewLine: boolean): void;
  dispose(): void;
}

export interface ProcessPorts {
  spawn(
    plan: PtyLaunch,
    values: Record<string, string>,
  ): EnvironmentPty | undefined;
  terminal(
    plan: ClientLaunch,
    values: Record<string, string>,
  ): EnvironmentTerminal;
  emit(event: Parameters<typeof sendEnvironmentEvent>[1]): void;
}

type Session = {
  runId: string;
  cwd: string;
} & (
  | { role: "client"; terminal: EnvironmentTerminal }
  | {
      role: "server" | "task";
      operation: PtyLaunch["operation"];
      process: EnvironmentPty;
    }
);

function details(
  { runId, cwd }: Session,
  message: string,
): EnvironmentOpenResponse {
  return { ok: true, runId, cwd, message };
}

function absent(runId?: string): EnvironmentOpenResponse {
  return {
    ok: false,
    runId,
    message: "No active Environment session was found.",
  };
}

export class EnvironmentSessions {
  private readonly active = new Map<string, Session>();

  constructor(private readonly ports: ProcessPorts) {}

  private server(root: string) {
    return [...this.active.values()].find(
      (s) => s.role === "server" && s.cwd === root,
    );
  }

  private latest(role: Session["role"]) {
    return [...this.active.values()].reverse().find((s) => s.role === role);
  }

  taskRunning() {
    return !!this.latest("task");
  }

  status(root: string) {
    const server = this.server(root);
    const client = this.latest("client");
    return {
      serverRunning: !!server,
      serverRunId: server?.runId,
      clientRunning: !!client,
      clientRunId: client?.runId,
    };
  }

  reuse(plan: PtyLaunch | ClientLaunch) {
    const existing = this.active.get(plan.runId);
    if (!existing) return;
    if (
      existing.role !== plan.role ||
      existing.cwd !== plan.cwd ||
      (existing.role !== "client" &&
        plan.role !== "client" &&
        existing.operation !== plan.operation)
    ) {
      throw new PublicError("The Environment run ID is already in use.");
    }
    if (existing.role === "client") {
      existing.terminal.show(false);
      this.active.delete(plan.runId);
      this.active.set(plan.runId, existing);
      return details(existing, "Environment coding terminal is already open.");
    }
    return details(
      existing,
      existing.role === "server"
        ? "Environment proxy server is already running in the background."
        : "Environment session is already running.",
    );
  }

  terminalClosed(terminal: EnvironmentTerminal) {
    for (const [runId, session] of this.active) {
      if (session.role === "client" && session.terminal === terminal)
        this.active.delete(runId);
    }
  }

  startClient(plan: ClientLaunch, values: Record<string, string>) {
    const { runId, cwd } = plan;
    const terminal = this.ports.terminal(plan, values);
    const session: Session = { role: "client", cwd, runId, terminal };
    this.active.set(runId, session);
    try {
      terminal.show(false);
      terminal.sendText(plan.command, true);
    } catch (error) {
      this.close(session);
      throw error;
    }
    return details(
      session,
      "Environment coding session opened in the IDE Terminal. Use the terminal panel for prompts and interactive confirmations.",
    );
  }

  startPty(plan: PtyLaunch, values: Record<string, string> = {}) {
    const { runId, cwd, role, title, command } = plan;
    const process = this.ports.spawn(plan, values);
    if (!process) {
      throw new PublicError(
        "Embedded terminal support is not available in this IDE build.",
      );
    }
    const session: Session = {
      runId,
      cwd,
      role,
      process,
      operation: plan.operation,
    };
    this.active.set(runId, session);
    try {
      process.onExit(({ exitCode }) => this.finish(session, exitCode));
      if (role === "task") {
        this.ports.emit({
          runId,
          kind: "start",
          stream: "system",
          title,
          cwd,
          command,
          text: title + "\n> " + command + "\n",
        });
        process.onData((data) => {
          if (this.active.get(runId) !== session) return;
          this.ports.emit({
            runId,
            kind: "chunk",
            stream: "stdout",
            text: stripAnsiForEnvironment(data),
          });
        });
      }
    } catch (error) {
      this.close(session);
      throw error;
    }
    return details(
      session,
      role === "server"
        ? "Environment proxy server started in the background."
        : "Environment coding session started in this tab.",
    );
  }

  private finish(session: Session, exitCode?: number) {
    const { runId, role } = session;
    // A delayed callback from an old PTY must not own a reused run ID.
    if (this.active.get(runId) !== session) return;
    this.active.delete(runId);
    if (role === "task") {
      this.ports.emit({
        runId,
        kind: "end",
        stream: "system",
        exitCode: exitCode ?? null,
        text:
          "\nEnvironment process exited with code " +
          (exitCode ?? "unknown") +
          "\n",
      });
    }
  }

  private close(session: Session) {
    if (session.role === "client") session.terminal.dispose();
    else session.process.kill();
    // Some PTYs report onExit synchronously, others late or never after a kill.
    this.finish(session);
  }

  input(runId?: string, value = "") {
    const session = runId && this.active.get(runId);
    if (!session || session.role === "client") return absent(runId);
    session.process.write(value);
    return details(session, "Input sent.");
  }

  stop(runId?: string) {
    const session = runId
      ? this.active.get(runId)
      : this.latest("client") ?? this.latest("task");
    if (!session) return absent(runId);
    this.close(session);
    return details(
      session,
      session.role === "client"
        ? "Environment coding terminal closed."
        : "Environment session stopped.",
    );
  }

  stopServer(root: string, runId?: string): EnvironmentOpenResponse {
    const session = this.server(root);
    if (session && runId && runId !== session.runId) {
      return {
        ok: false,
        cwd: root,
        runId,
        message: "A different Environment proxy server is running.",
      };
    }
    if (!session) {
      return {
        ok: true,
        cwd: root,
        runId,
        message: "Environment proxy server is not running.",
      };
    }
    this.close(session);
    return details(session, "Environment proxy server stopped.");
  }

  dispose() {
    for (const session of [...this.active.values()]) {
      try {
        this.close(session);
      } catch {
        // A failed cleanup must not prevent other terminals from being closed.
        console.warn("Could not close an Environment session.");
      }
    }
    this.active.clear();
  }
}
