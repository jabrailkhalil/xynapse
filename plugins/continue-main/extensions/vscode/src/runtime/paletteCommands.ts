import * as vscode from "vscode";
import { publicErrorMessage } from "../../../../core/util/publicError";
import { collectPaletteOutput, type PaletteMode } from "./paletteOutput";
import { getRuntimeRequestRunId } from "./prompts";
import type { RuntimeDoctorRequest, RuntimePromptRequest } from "./protocol";
import { createLabRunId, runtimeCommand } from "./runLifecycle";

const scheme = "xynapse-runtime";
type Request = RuntimeDoctorRequest | RuntimePromptRequest;
export type PaletteRun = {
  token: vscode.CancellationToken;
  collect(
    executable: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
  ): Promise<void>;
};

export function createRuntimeCommands(
  context: vscode.ExtensionContext,
  sidebar: Parameters<typeof runtimeCommand>[0],
) {
  // Unlike a virtual document with its text in the URI, these tabs never put
  // a response in editor history, tab labels, or a filename.
  const results = new Map<string, string>();
  const pending = new Set<AbortController>();
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: (uri) => results.get(uri.toString()),
    }),
    vscode.workspace.onDidCloseTextDocument(({ uri }) => {
      if (uri.scheme === scheme) results.delete(uri.toString());
    }),
    {
      dispose() {
        for (const controller of pending) controller.abort();
        results.clear();
      },
    },
  );

  return function command<T extends Request>(
    mode: PaletteMode,
    launch: (
      runId: string,
      signal: AbortSignal,
      request?: T,
      palette?: PaletteRun,
    ) => Promise<void>,
  ) {
    const webview = runtimeCommand(sidebar, launch);
    return async (request?: T) => {
      if (getRuntimeRequestRunId(request)) return webview(request);
      const id = createLabRunId();
      const doctor = mode === "doctor";
      const title = doctor
        ? "Xynapse runtime diagnostics"
        : "Xynapse Core response";
      const controller = new AbortController();
      const { signal } = controller;
      const text = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title,
          cancellable: true,
        },
        async (_, token) => {
          pending.add(controller);
          const cancellation = token.onCancellationRequested(() =>
            controller.abort(),
          );
          try {
            if (token.isCancellationRequested) return;
            let response: string | undefined;
            const cancelled = new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => resolve(), { once: true });
            });
            await Promise.race([
              cancelled,
              launch(id, signal, request, {
                token,
                async collect(executable, args, cwd, env) {
                  response = await collectPaletteOutput(
                    mode,
                    executable,
                    args,
                    cwd,
                    env,
                    signal,
                  );
                },
              }),
            ]);
            return response;
          } catch (error) {
            return publicErrorMessage(error);
          } finally {
            pending.delete(controller);
            cancellation.dispose();
          }
        },
      );
      if (!text || signal.aborted) return;
      const label = doctor ? "Diagnostics" : "Response";
      const uri = vscode.Uri.from({
        scheme,
        path: "/" + label + "-" + id + ".txt",
      });
      results.set(uri.toString(), title + "\n\n" + text + "\n");
      try {
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(document, {
          preview: false,
          preserveFocus: true,
        });
        return uri;
      } catch {
        results.delete(uri.toString());
        void vscode.window.showErrorMessage(
          "Could not open the Xynapse result tab.",
        );
      }
    };
  };
}
