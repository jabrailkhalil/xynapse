import { fetchwithRequestOptions } from "@xynapse/fetch";
import { Response } from "node-fetch";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Logger } from "../util/Logger.js";
import { PublicError } from "../util/publicError.js";
import Anthropic from "./llms/Anthropic.js";
import OpenAI from "./llms/OpenAI.js";
import YandexGpt from "./llms/YandexGpt.js";

vi.mock("@xynapse/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xynapse/fetch")>()),
  fetchwithRequestOptions: vi.fn(),
}));
vi.mock("../util/Logger.js", () => ({ Logger: { error: vi.fn() } }));

const transport = vi.mocked(fetchwithRequestOptions);
const credential = "test-private-credential";
const url = "https://example.invalid/v1/chat/completions?key=" + credential;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe.each([OpenAI, Anthropic, YandexGpt])("provider fetch", (Provider) => {
  test(
    Provider.providerName +
      " classifies errors without copying the failed request",
    async () => {
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const model = new Provider({ model: "test", apiKey: credential });
      const init = { status: 401, statusText: credential, url };
      transport
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: credential }), init),
        )
        .mockRejectedValueOnce(
          Object.assign(new PublicError(credential), { status: 403 }),
        )
        .mockRejectedValueOnce({ status: credential, message: credential });

      for (const status of [401, 403, undefined]) {
        const failure = await model
          .fetch(url, { method: "POST" })
          .catch((e) => e);
        expect(failure).toBeInstanceOf(PublicError);
        expect(failure.status).toBe(status);
        expect(String(failure)).not.toContain(credential);
        expect(JSON.stringify(failure)).not.toContain(credential);
        if (status) expect(failure.message).toMatch(/access was denied/);
      }
      expect(transport).toHaveBeenCalledTimes(3);
      const logged = vi.mocked(Logger.error).mock.calls;
      expect(logged).toHaveLength(3);
      for (const [error, context] of logged) {
        expect(String(error)).not.toContain(credential);
        expect(JSON.stringify(context)).not.toContain(credential);
      }
      expect(JSON.stringify(debug.mock.calls)).not.toContain(credential);
    },
  );

  test(
    Provider.providerName +
      " preserves cancellation without copying provider text",
    async () => {
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      const model = new Provider({ model: "test", apiKey: credential });
      transport.mockRejectedValueOnce(
        Object.assign(new Error(credential), { name: "AbortError" }),
      );
      const failure = model.fetch(url);
      await expect(failure).rejects.toMatchObject({ name: "AbortError" });
      await expect(failure).rejects.not.toThrow(credential);
      expect(debug).not.toHaveBeenCalled();
    },
  );
});
