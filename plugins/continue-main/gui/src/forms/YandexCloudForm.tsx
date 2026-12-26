import { ArrowPathIcon, CheckCircleIcon } from "@heroicons/react/24/outline";
import type { YandexCloudImportResult } from "core/config/yandexCloud";
import { FormEvent, useContext, useRef, useState } from "react";
import { Button, Input, SecondaryButton } from "../components";
import { ModelIcon } from "../components/modelSelection/ModelIcon";
import { IdeMessengerContext } from "../context/IdeMessenger";

const importError =
  "Could not import models. Check your connection and try again.";
// Display only known diagnostics from core/config/yandexCloud.ts. A bridge
// or provider failure can otherwise include a URL, credentials or headers.
const safeDiagnostics = new Set([
  "Choose one Yandex Cloud API key source.",
  "YANDEX_API_KEY is not set. Set it in the IDE host environment and restart the editor.",
  "YANDEX_API_KEY is invalid. Check the environment variable and restart the editor.",
  "Check shared requestOptions. Remove conflicting authentication or routing headers and enable TLS verification before importing.",
  "Enter a valid Yandex Cloud API key.",
  "Enter the Folder ID from Yandex Cloud.",
  "Yandex Cloud returned an invalid model list. Try again.",
  "Yandex Cloud rejected the API key. Check it and try again.",
  "Access denied. Check the Folder ID, the ai.languageModels.user role, and the yc.ai.models.viewer key scope.",
  "Yandex Cloud rate limit reached. Try again shortly.",
  "Yandex Cloud could not list models. Try again later.",
  "Yandex Cloud connection timed out. Try again.",
  "Could not connect to Yandex Cloud. Check your connection and try again.",
  "No chat models are available in this folder. Check the Folder ID and API key permissions.",
  "Could not save the local configuration. Check its syntax and file permissions, then try again.",
]);

interface YandexCloudFormProps {
  onDone?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export function YandexCloudForm({
  onDone,
  onBusyChange,
}: YandexCloudFormProps) {
  const ideMessenger = useContext(IdeMessengerContext);
  const [apiKey, setApiKey] = useState("");
  const [useEnvironmentApiKey, setUseEnvironmentApiKey] = useState(false);
  const [folderId, setFolderId] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [result, setResult] = useState<YandexCloudImportResult>();
  const canImport =
    !!folderId.trim() && (useEnvironmentApiKey || !!apiKey.trim());

  async function importModels(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !canImport) return;
    pending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setResult(undefined);
    try {
      const response = await ideMessenger.request(
        "config/importYandexCloud",
        useEnvironmentApiKey
          ? { folderId: folderId.trim(), useEnvironmentApiKey: true }
          : { folderId: folderId.trim(), apiKey: apiKey.trim() },
      );
      const imported =
        response.status === "success" ? response.content : undefined;
      if (imported?.ok) {
        setResult(imported);
        setApiKey("");
      } else {
        setResult({
          ok: false,
          message:
            imported && safeDiagnostics.has(imported.message)
              ? imported.message
              : importError,
        });
      }
    } catch {
      setResult({ ok: false, message: importError });
    } finally {
      pending.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <form
      onSubmit={importModels}
      className="mx-auto w-full max-w-md space-y-5"
      aria-label="Connect Yandex Cloud"
      aria-busy={busy}
    >
      <div>
        <div className="flex items-center gap-2">
          <img
            src={`${window.vscMediaUrl ?? ""}/logos/yandex-cloud.png`}
            alt=""
            className="h-6 w-6 object-contain"
          />
          <h2 className="m-0 text-xl">Yandex Cloud</h2>
        </div>
        <p className="text-description text-sm leading-5">
          One API key connects all available chat models in your folder,
          including YandexGPT, Alice, DeepSeek, Qwen, and GPT-OSS.
        </p>
      </div>
      <div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-primary mt-0.5 shrink-0"
            aria-describedby="yandex-cloud-key-storage"
            checked={useEnvironmentApiKey}
            disabled={busy}
            onChange={(event) => {
              setApiKey("");
              setResult(undefined);
              setUseEnvironmentApiKey(event.target.checked);
            }}
          />
          <span className="min-w-0 break-words">
            Use YANDEX_API_KEY from environment
          </span>
        </label>
        <p
          id="yandex-cloud-key-storage"
          className="text-description-muted mt-1 break-words text-xs leading-5"
        >
          {useEnvironmentApiKey
            ? "The IDE host reads the key. Only the reference $YANDEX_API_KEY is saved in the local profile. Restart the editor after setting the variable."
            : "Importing saves your API key as plain text in the local Xynapse profile. Use the environment option to keep the key out of the profile."}
        </p>
        {!useEnvironmentApiKey && (
          <>
            <label
              htmlFor="yandex-cloud-api-key"
              className="mb-1 block text-sm font-medium"
            >
              API key
            </label>
            <Input
              id="yandex-cloud-api-key"
              name="yandex-cloud-api-key"
              aria-describedby="yandex-cloud-key-storage"
              type="password"
              autoComplete="off"
              spellCheck={false}
              required={!result?.ok}
              disabled={busy}
              value={apiKey}
              onChange={(event) => {
                setResult(undefined);
                setApiKey(event.target.value);
              }}
              placeholder="Paste your Yandex Cloud API key"
              className="w-full"
            />
          </>
        )}
      </div>
      <div>
        <label
          htmlFor="yandex-cloud-folder-id"
          className="mb-1 block text-sm font-medium"
        >
          Folder ID
        </label>
        <Input
          id="yandex-cloud-folder-id"
          name="yandex-cloud-folder-id"
          autoComplete="off"
          spellCheck={false}
          required={!result?.ok}
          disabled={busy}
          value={folderId}
          onChange={(event) => {
            setResult(undefined);
            setFolderId(event.target.value);
          }}
          placeholder="Enter the folder ID"
          className="w-full"
        />
        <p className="text-description-muted mt-1 text-xs">
          Copy it from the folder menu in Yandex Cloud.
        </p>
      </div>
      <Button
        type="submit"
        disabled={busy || !canImport}
        className="flex w-full items-center justify-center gap-2"
      >
        {busy && <ArrowPathIcon className="h-4 w-4 animate-spin" />}
        {busy ? "Connecting and importing…" : "Connect and import all models"}
      </Button>
      <p className="text-description-muted text-xs leading-5">
        Import updates matching Yandex Cloud models in your local profile.
      </p>
      <SecondaryButton
        type="button"
        onClick={() =>
          ideMessenger.post(
            "openUrl",
            "https://aistudio.yandex.ru/en/docs/ai-studio/operations/models/get",
          )
        }
        className="!m-0"
      >
        Get a key and Folder ID
      </SecondaryButton>
      {result &&
        (result.ok ? (
          <div
            role="status"
            className="border-border rounded-lg border border-solid p-3"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircleIcon className="h-5 w-5" aria-hidden="true" />
              {result.added} added · {result.updated} updated
            </div>
            <p className="text-description text-sm">
              {result.preserved
                ? "Existing custom connections were kept. Select an imported model by name in Chat before sending a task."
                : "Choose an imported model in the chat model selector."}
            </p>
            {result.usesProxy && (
              <p className="text-description text-sm">
                A configured proxy is still active for these models. Check that
                you trust it before use.
              </p>
            )}
            {result.warning && (
              <p className="text-sm">
                Reload the IDE window to refresh the model list.
              </p>
            )}
            <ul className="m-0 max-h-56 list-none space-y-2 overflow-auto p-0">
              {result.models.map((model) => (
                <li key={model.id} className="flex items-center gap-2 text-sm">
                  <ModelIcon model={model.id} provider="yandex_gpt" />
                  {model.name}
                </li>
              ))}
            </ul>
            {onDone && (
              <Button type="button" onClick={onDone} className="mt-4 w-full">
                Done
              </Button>
            )}
          </div>
        ) : (
          <p role="alert" className="text-error text-sm leading-5">
            {result.message}
          </p>
        ))}
    </form>
  );
}
