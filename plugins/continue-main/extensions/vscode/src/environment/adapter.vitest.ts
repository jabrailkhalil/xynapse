import { describe, expect, it, vi } from "vitest";

import { describeManagedEnvironment } from "../runtime/managedEnvironment";
import type { EnvironmentOpenRequest } from "../runtime/protocol";
import { ENVIRONMENT_SUPPORTED_PROVIDERS } from "../runtime/providers";
import { EnvironmentAdapter, type EnvironmentPorts } from "./adapter";
import type { EnvironmentLocation } from "./paths";
import type { EnvironmentPty } from "./sessions";

class FakePty implements EnvironmentPty {
  write = vi.fn();
  kill = vi.fn();
  data: (value: string) => void = () => {};
  exit: (event: { exitCode?: number }) => void = () => {};
  onData(listener: typeof this.data) {
    this.data = listener;
  }
  onExit(listener: typeof this.exit) {
    this.exit = listener;
  }
}

function terminal() {
  return { show: vi.fn(), sendText: vi.fn(), dispose: vi.fn() };
}

const start = {
  action: "startClient",
  runId: "test",
  permissionMode: "plan",
} as const;
const selected = {
  FCC_PROVIDER: "deepseek",
  MODEL: "deepseek/chat",
  DEEPSEEK_API_KEY: "test-private",
};
const installed = { clientInstalled: true, fccInstalled: true };

function harness() {
  const location: EnvironmentLocation = {
    cwd: "/project",
    root: "/home/upstream",
    parent: "/home",
    exists: true,
    error: undefined,
    paths: {
      environmentHome: "/home",
      environmentEnvPath: "/home/environment.env",
      projectStateRoot: "/project/.xynapse/environment",
    },
  };
  const clients: ReturnType<typeof terminal>[] = [];
  const processes: FakePty[] = [];
  const ports = {
    resolve: () => location,
    ensureDirectory: vi.fn(),
    configure: vi.fn<EnvironmentPorts["configure"]>(async () => ({
      ok: true,
      managed: selected,
    })),
    status: vi.fn((values = selected as Record<string, string>) =>
      describeManagedEnvironment(values, {}, {}),
    ),
    inspect: vi.fn(async () => ({
      ...installed,
      upstreamCommit: "abcdef",
      upstreamDirty: false,
      uvInstalled: true,
      python314Installed: true,
    })),
    installation: vi.fn<EnvironmentPorts["installation"]>(
      async () => installed,
    ),
    emit: vi.fn<EnvironmentPorts["emit"]>(),
    spawn: vi.fn<EnvironmentPorts["spawn"]>(() => {
      const process = new FakePty();
      processes.push(process);
      return process;
    }),
    terminal: vi.fn<EnvironmentPorts["terminal"]>(() => {
      const client = terminal();
      clients.push(client);
      return client;
    }),
  } satisfies EnvironmentPorts;
  const adapter = new EnvironmentAdapter(ports);
  return {
    adapter,
    ports,
    clients,
    processes,
    location,
    open: adapter.open.bind(adapter),
  };
}

describe("Environment command contract without VS Code or native modules", () => {
  it("reports status without initializing a provider or launching a task", async () => {
    const { open, ports, location } = harness();
    const status = await open({
      permissionMode: "acceptEdits",
      runId: "inspect",
    });
    expect(status).toMatchObject({
      ok: true,
      cwd: location.cwd,
      ...location.paths,
      upstreamRoot: location.root,
      permissionMode: "acceptEdits",
      runId: "inspect",
      ...installed,
      serverRunning: false,
      clientRunning: false,
      environmentApiKeyConfigured: true,
      environmentProvider: "deepseek",
      supportedProviders: ENVIRONMENT_SUPPORTED_PROVIDERS,
    });
    expect(JSON.stringify(status)).not.toContain("test-private");
    expect(ports.configure).not.toHaveBeenCalled();
    expect(ports.ensureDirectory).not.toHaveBeenCalled();
    expect(ports.spawn).not.toHaveBeenCalled();
  });

  it("starts a quiet proxy and keeps the integrated terminal interactive", async () => {
    const { open, clients, processes, ports, location } = harness();
    const result = await open(start);
    expect(result).toMatchObject({
      ok: true,
      cwd: location.cwd,
      runId: "test",
      serverRunId: "test-server",
      clientRunId: "test",
      clientRunning: true,
      serverRunning: true,
      ...location.paths,
    });
    expect(JSON.stringify(result)).not.toContain("test-private");
    expect(ports.spawn).toHaveBeenCalledWith(
      expect.objectContaining({
        role: "server",
        cwd: location.root,
        runId: "test-server",
      }),
      selected,
    );
    expect(clients[0].show).toHaveBeenCalledWith(false);
    expect(clients[0].sendText).toHaveBeenCalledWith(
      "fcc-claude --permission-mode 'plan'",
      true,
    );
    processes[0].data("test-private");
    expect(ports.emit).not.toHaveBeenCalled();
    await open(start);
    expect(ports.configure).toHaveBeenCalledTimes(1);
    expect(clients[0].show).toHaveBeenCalledTimes(2);
    expect(processes).toHaveLength(1);
    expect(await open({ action: "stop" })).toMatchObject({
      ok: true,
      clientRunning: false,
      serverRunning: true,
    });
    expect(clients[0].dispose).toHaveBeenCalledOnce();
    expect(
      await open({ action: "stopServer", runId: "test-server" }),
    ).toMatchObject({ ok: true, serverRunning: false });
    expect(processes[0].kill).toHaveBeenCalledOnce();
    expect((await open({ action: "stopServer" })).ok).toBe(true);
  });

  it("supports checkout bootstrap, task input and exactly one terminal event", async () => {
    const { open, ports, location, processes } = harness();
    location.exists = false;
    location.error = "Missing checkout.";
    expect((await open()).ok).toBe(false);
    expect(ports.inspect).not.toHaveBeenCalled();
    const request = { action: "update", runId: "checkout" } as const;
    expect(await open(request)).toMatchObject({
      ok: true,
      cwd: location.parent,
    });
    expect(ports.ensureDirectory).toHaveBeenCalledWith(location.parent);
    expect(ports.spawn).toHaveBeenCalledWith(
      expect.objectContaining({
        command: expect.stringContaining("git clone"),
      }),
      {},
    );
    expect((await open(request)).ok).toBe(true);
    expect((await open({ action: "install", runId: "race" })).ok).toBe(false);
    expect(processes).toHaveLength(1);
    expect(processes[0].write).not.toHaveBeenCalled();
    await open({ action: "sendInput", runId: "checkout", input: "yes\r" });
    expect(processes[0].write).toHaveBeenCalledWith("yes\r");
    processes[0].data("\x1b[31moutput\x1b[0m");
    processes[0].exit({ exitCode: 17 });
    processes[0].exit({ exitCode: 0 });
    processes[0].data("late");
    expect(ports.emit.mock.calls.map(([event]) => event)).toEqual([
      expect.objectContaining({
        kind: "start",
        runId: "checkout",
        stream: "system",
      }),
      { runId: "checkout", kind: "chunk", stream: "stdout", text: "output" },
      expect.objectContaining({ kind: "end", exitCode: 17 }),
    ]);
    expect((await open({ action: "sendInput", runId: "checkout" })).ok).toBe(
      false,
    );
    expect(ports.configure).not.toHaveBeenCalled();
  });

  it("does not pull an unrecognized checkout or configure a missing client", async () => {
    const { open, location, ports } = harness();
    location.error = "Not an upstream project.";
    expect((await open({ action: "update" })).ok).toBe(false);
    location.error = undefined;
    location.cwd = undefined;
    expect((await open(start)).message).toContain("project folder");
    location.cwd = "/project";
    ports.installation.mockResolvedValueOnce({
      clientInstalled: false,
      fccInstalled: false,
    });
    expect((await open(start)).message).toContain("client is not installed");
    expect(ports.spawn).not.toHaveBeenCalled();
    expect(ports.configure).not.toHaveBeenCalled();
    expect(ports.ensureDirectory).not.toHaveBeenCalled();
  });

  it("ignores delayed callbacks after stop and a new run with the same ID", async () => {
    const { open, processes, ports } = harness();
    const request = { action: "install", runId: "reused" } as const;
    await open(request);
    await open({ action: "stop", runId: "reused" });
    await open(request);
    processes[0].data("late");
    processes[0].exit({ exitCode: 1 });
    await open({ action: "sendInput", runId: "reused", input: "yes" });
    expect(processes[1].write).toHaveBeenCalledWith("yes");
    processes[1].exit({ exitCode: 0 });
    expect(ports.emit.mock.calls.map(([event]) => event.kind)).toEqual([
      "start",
      "end",
      "start",
      "end",
    ]);
  });

  it("does not let stale server or terminal callbacks remove replacements", async () => {
    const { adapter, open, processes, clients } = harness();
    await open(start);
    await open({ action: "stop", runId: "test" });
    await open(start);
    expect(processes[0].kill).toHaveBeenCalledOnce();
    processes[0].exit({ exitCode: 0 });
    adapter.sessions.terminalClosed(clients[0]);
    expect(await open()).toMatchObject({
      serverRunning: true,
      clientRunning: true,
    });
    adapter.sessions.terminalClosed(clients[1]);
    processes[1].exit({ exitCode: 3 });
    expect(await open()).toMatchObject({
      serverRunning: false,
      clientRunning: false,
    });
  });

  it("keeps the existing server when the new preflight fails", async () => {
    const { open, ports, processes } = harness();
    const request = { action: "startServer", runId: "current" } as const;
    await open(request);
    await open(request);
    ports.configure.mockResolvedValueOnce({
      ok: false,
      message: "Missing profile.",
    });
    expect(await open(start)).toMatchObject({
      ok: false,
      serverRunId: "current",
      message: "Missing profile.",
    });
    expect(processes).toHaveLength(1);
    expect(processes[0].kill).not.toHaveBeenCalled();
    expect((await open({ action: "install", runId: "current" })).ok).toBe(
      false,
    );
    expect(await open({ action: "stopServer", runId: "stale" })).toMatchObject({
      ok: false,
      serverRunning: true,
    });
  });

  it("distinguishes setup actions and refocuses the correct interactive session", async () => {
    const { open, clients, processes } = harness();
    await open({ action: "install", runId: "setup" });
    expect((await open({ action: "update", runId: "setup" })).ok).toBe(false);
    processes[0].exit({ exitCode: 0 });
    await open(start);
    await open({ ...start, runId: "other" });
    expect((await open(start)).clientRunId).toBe("test");
    await open({ action: "stop" });
    expect(clients[0].dispose).toHaveBeenCalledOnce();
    expect(clients[1].dispose).not.toHaveBeenCalled();
  });

  it("cancels a pending client before configuration and rejects competing operations", async () => {
    const { open, ports } = harness();
    let finish!: (value: typeof installed) => void;
    ports.installation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = open(start);
    expect((await open({ action: "startServer", runId: "other" })).ok).toBe(
      false,
    );
    expect((await open({ action: "stop", runId: "test" })).ok).toBe(true);
    finish(installed);
    expect(await pending).toMatchObject({
      ok: false,
      message: expect.stringContaining("cancelled"),
    });
    expect(ports.configure).not.toHaveBeenCalled();
    expect(ports.spawn).not.toHaveBeenCalled();
    expect((await open(start)).ok).toBe(true);
  });

  it("releases the launch slot while initialization remains unresolved", async () => {
    const { open, ports, processes } = harness();
    let ready!: () => void;
    const configured = new Promise<void>((resolve) => {
      ready = resolve;
    });
    ports.configure.mockImplementationOnce(() => {
      ready();
      return new Promise(() => {});
    });
    const first = open(start);
    await configured;
    const stopped = open({ action: "stopServer", runId: "test-server" });
    const next = open(start);
    expect(await stopped).toMatchObject({
      ok: true,
      message: expect.stringContaining("cancelled"),
    });
    expect((await first).ok).toBe(false);
    expect((await next).ok).toBe(true);
    expect(processes).toHaveLength(1);
  });

  it("rolls back the new proxy and terminal if sendText throws", async () => {
    const { open, ports, processes } = harness();
    const client = terminal();
    client.sendText.mockImplementation(() => {
      throw new Error("test-private");
    });
    ports.terminal.mockReturnValueOnce(client);
    const result = await open(start);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("test-private");
    expect(client.dispose).toHaveBeenCalledOnce();
    expect(processes[0].kill).toHaveBeenCalledOnce();
    expect(await open()).toMatchObject({
      serverRunning: false,
      clientRunning: false,
    });
  });

  it("returns public errors for missing PTY and private spawn failures", async () => {
    const { open, ports } = harness();
    ports.spawn.mockReturnValueOnce(undefined);
    expect((await open(start)).message).toContain("Embedded terminal");
    ports.spawn.mockImplementationOnce(() => {
      throw new Error("test-private");
    });
    const result = await open(start);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("test-private");
    expect(ports.terminal).not.toHaveBeenCalled();
  });

  it("retains a failed kill for retry and disposes all remaining resources", async () => {
    const { adapter, open, clients, processes } = harness();
    await open(start);
    processes[0].kill.mockImplementationOnce(() => {
      throw new Error("test-private");
    });
    expect((await open({ action: "stopServer" })).ok).toBe(false);
    expect((await open()).serverRunning).toBe(true);
    adapter.dispose();
    adapter.dispose();
    expect(clients[0].dispose).toHaveBeenCalledOnce();
    expect(processes[0].kill).toHaveBeenCalledTimes(2);
    expect((await open(start)).ok).toBe(false);
  });

  it.each([
    { runId: "" },
    { runId: 4 },
    { runId: "bad\rname" },
    { input: 2 },
    { workspaceDir: ["bad"] },
  ])(
    "rejects malformed control requests %j without affecting an active run",
    async (invalid) => {
      const { open, clients } = harness();
      await open(start);
      const request = {
        action: "stop",
        ...invalid,
      } as unknown as EnvironmentOpenRequest;
      expect((await open(request)).ok).toBe(false);
      expect(clients[0].dispose).not.toHaveBeenCalled();
    },
  );
});
