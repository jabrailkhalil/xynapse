import * as http from "node:http";
import {
  PublicError,
  publicErrorMessage,
} from "../../../../core/util/publicError";
import {
  type JsonObject,
  anthropicEvents,
  toAnthropicMessage,
  toOpenAiRequest,
} from "./bridgeProtocol";

export type XynapseEnvironmentBridgeConfig = {
  apiKey: string;
  baseUrl: string;
  folderId: string;
  model: string;
  modelUri: string;
  sourceLabel: string;
};

let xynapseEnvironmentBridgeServer: http.Server | undefined;
let xynapseEnvironmentBridgeBaseUrl: string | undefined;
let xynapseEnvironmentBridgeConfig: XynapseEnvironmentBridgeConfig | undefined;

type BridgeRequest = AsyncIterable<unknown> & { url?: string; method?: string };
type BridgeResponse = {
  destroyed: boolean;
  writeHead(status: number, headers: Record<string, string>): unknown;
  write(chunk: string): unknown;
  end(text?: string): unknown;
};

class InvalidRequest extends PublicError {}

async function readBridgeJsonBody(req: BridgeRequest): Promise<JsonObject> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    const body: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (body && typeof body === "object" && !Array.isArray(body))
      return body as JsonObject;
  } catch {
    // JSON parser diagnostics can include private request text.
  }
  throw new InvalidRequest("The bridge request must contain a JSON object.");
}

function sendBridgeJson(res: BridgeResponse, status: number, body: JsonObject) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function callYandexOpenAiBridge(
  config: XynapseEnvironmentBridgeConfig,
  body: JsonObject,
): Promise<unknown> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Api-Key ${config.apiKey}`,
    },
    body: JSON.stringify(toOpenAiRequest(config.modelUri, body)),
  });
  if (!response.ok) {
    throw new PublicError(
      `Yandex Cloud API request failed (HTTP ${response.status}). Check provider access and try again.`,
    );
  }
  return response.json();
}

function writeEvents(
  res: BridgeResponse,
  message: ReturnType<typeof toAnthropicMessage>,
) {
  for (const event of anthropicEvents(message)) {
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
}

async function sendAnthropicBridgeSseWithKeepalive(
  res: BridgeResponse,
  model: string,
  completion: Promise<unknown>,
) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  res.write(": xynapse-bridge-start\n\n");
  const keepAlive = setInterval(() => {
    if (!res.destroyed) res.write(": xynapse-bridge-keepalive\n\n");
  }, 15_000);
  try {
    const message = toAnthropicMessage(model, await completion);
    if (!res.destroyed) writeEvents(res, message);
  } catch (error) {
    if (res.destroyed) return;
    const text =
      "Xynapse Environment provider error: " + publicErrorMessage(error);
    writeEvents(
      res,
      toAnthropicMessage(model, {
        choices: [{ message: { content: text } }],
        usage: { completion_tokens: Math.max(1, Math.ceil(text.length / 4)) },
      }),
    );
  } finally {
    clearInterval(keepAlive);
    res.end();
  }
}

export async function handleXynapseEnvironmentBridgeRequest(
  req: BridgeRequest,
  res: BridgeResponse,
  config: XynapseEnvironmentBridgeConfig | undefined,
  complete = callYandexOpenAiBridge,
) {
  if (!config) {
    sendBridgeJson(res, 503, {
      error: "Xynapse Environment bridge is not configured.",
    });
    return;
  }
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname.replace(/\/+$/, "");
    if (
      req.method === "GET" &&
      (pathname === "/health" || pathname === "/v1/health")
    ) {
      sendBridgeJson(res, 200, { ok: true });
      return;
    }

    if (
      req.method === "GET" &&
      (pathname === "/models" || pathname === "/v1/models")
    ) {
      sendBridgeJson(res, 200, {
        object: "list",
        data: [
          {
            id: config.model,
            object: "model",
            owned_by: "xynapse",
          },
        ],
      });
      return;
    }

    if (
      req.method === "POST" &&
      (pathname === "/v1/messages/count_tokens" ||
        pathname === "/messages/count_tokens" ||
        pathname === "/v1/count_tokens" ||
        pathname === "/count_tokens")
    ) {
      const body = await readBridgeJsonBody(req);
      const roughText = JSON.stringify(body?.messages ?? body ?? "");
      sendBridgeJson(res, 200, {
        input_tokens: Math.max(1, Math.ceil(roughText.length / 4)),
      });
      return;
    }

    if (
      req.method === "POST" &&
      (pathname === "/v1/messages" || pathname === "/messages")
    ) {
      const body = await readBridgeJsonBody(req);
      const completion = complete(config, body);
      if (body.stream === false) {
        sendBridgeJson(
          res,
          200,
          toAnthropicMessage(config.model, await completion),
        );
      } else {
        await sendAnthropicBridgeSseWithKeepalive(
          res,
          config.model,
          completion,
        );
      }
      return;
    }

    sendBridgeJson(res, 404, {
      error: `Unsupported bridge route: ${req.method} ${pathname}`,
    });
  } catch (error) {
    sendBridgeJson(res, error instanceof InvalidRequest ? 400 : 500, {
      error: publicErrorMessage(error),
    });
  }
}

export async function ensureXynapseEnvironmentBridge(
  config: XynapseEnvironmentBridgeConfig,
) {
  xynapseEnvironmentBridgeConfig = config;
  if (xynapseEnvironmentBridgeServer && xynapseEnvironmentBridgeBaseUrl) {
    return xynapseEnvironmentBridgeBaseUrl;
  }

  const preferredPort =
    Number(process.env.XYNAPSE_ENVIRONMENT_BRIDGE_PORT) || 53518;
  const listen = (port: number) =>
    new Promise<void>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void handleXynapseEnvironmentBridgeRequest(
          req,
          res,
          xynapseEnvironmentBridgeConfig,
        );
      });
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          server.close();
          reject(
            new Error("Could not allocate Xynapse Environment bridge port."),
          );
          return;
        }
        xynapseEnvironmentBridgeServer = server;
        xynapseEnvironmentBridgeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
        resolve();
      });
    });

  try {
    await listen(preferredPort);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "EADDRINUSE") {
      throw error;
    }
    await listen(0);
  }

  return xynapseEnvironmentBridgeBaseUrl!;
}
