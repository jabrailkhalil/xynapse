import {
  ChevronLeftIcon,
  CloudIcon,
  KeyIcon,
  RectangleStackIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { OnboardingModes } from "core/protocol/core";
import {
  useContext,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useAuth } from "../../../context/Auth";
import { IdeMessengerContext } from "../../../context/IdeMessenger";
import { YandexCloudForm } from "../../../forms/YandexCloudForm";
import { ConnectionFields } from "../../../pages/AddNewModel/ConnectionFields";
import {
  connectionFields,
  initialValues,
  providerChoices,
  type ProviderChoice,
} from "../../../pages/AddNewModel/modelConnection";
import { SingleModelForm } from "../../../pages/AddNewModel/SingleModelForm";
import ModelSelectionListbox from "../../modelSelection/ModelSelectionListbox";
import { Button } from "../../ui";
import { useSubmitOnboarding } from "../hooks/useSubmitOnboarding";

type SetupMode = "choice" | "yandex" | "manual" | "presets";

// The host's setupProviderConfig offers bundles only for these providers.
// Providers without a bundle (including Anthropic) use the single-model flow.
const presets = providerChoices.filter((p) =>
  ["gigachat", "yandex_gpt", "openai", "gemini"].includes(p.id),
);

interface StepProps {
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}

function PresetForm({
  provider,
  busy,
  onBusyChange,
  onDone,
}: StepProps & { provider: ProviderChoice }) {
  const messenger = useContext(IdeMessengerContext);
  const [values, setValues] = useState(() => initialValues(provider));
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const apiKey = values.apiKey?.trim();
  const folderId =
    provider.id === "yandex_gpt" ? values.folderId?.trim() : undefined;
  const ready =
    !!apiKey &&
    connectionFields(provider).every(
      (f) => !f.required || values[f.key]?.trim(),
    );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy || pending.current) return;
    pending.current = true;
    onBusyChange(true);
    setFailed(false);
    try {
      const result = await messenger.request("onboarding/complete", {
        mode: OnboardingModes.API_KEY,
        provider: provider.provider,
        apiKey,
        folderId,
      });
      if (result.status !== "success") {
        setFailed(true);
        return;
      }
      onDone();
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      onBusyChange(false);
    }
  }

  return (
    <form
      onSubmit={save}
      aria-label="Connect provider presets"
      aria-busy={busy}
    >
      <fieldset disabled={busy} className="m-0 min-w-0 space-y-4 border-0 p-0">
        <ConnectionFields
          provider={provider}
          values={values}
          onChange={setValues}
        />
        {failed && (
          <p role="alert" className="text-error text-sm">
            Could not add these models. Check your local YAML profile and try
            again.
          </p>
        )}
        <Button type="submit" className="w-full" disabled={busy || !ready}>
          {busy ? "Saving…" : `Add ${provider.title} presets`}
        </Button>
      </fieldset>
    </form>
  );
}

function SetupOption({
  icon,
  title,
  description,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border text-foreground hover:bg-input flex w-full cursor-pointer items-start gap-3 rounded-lg border border-solid bg-transparent p-3 text-left"
    >
      <span className="bg-input shrink-0 rounded-lg p-2" aria-hidden="true">
        {icon}
      </span>
      <span>
        <span className="block text-base font-semibold">{title}</span>
        <span className="text-description mt-1 block text-sm leading-5">
          {description}
        </span>
      </span>
    </button>
  );
}

export function OnboardingProvidersTab({ isDialog }: { isDialog?: boolean }) {
  const messenger = useContext(IdeMessengerContext);
  const { selectedProfile, profiles } = useAuth();
  const local =
    selectedProfile?.id === "local"
      ? selectedProfile
      : profiles?.find((p) => p.id === "local");
  const usesJson = /\.jsonc?(?:$|[?#])/i.test(local?.uri ?? "");
  const [mode, setMode] = useState<SetupMode>("choice");
  const [provider, setProvider] = useState(presets[0]);
  const [busy, setBusy] = useState(false);
  const { finishOnboarding } = useSubmitOnboarding(
    OnboardingModes.API_KEY,
    isDialog,
  );
  const step = { busy, onBusyChange: setBusy, onDone: finishOnboarding };

  return (
    <div className="mx-auto mt-5 w-full max-w-md space-y-4">
      {mode === "choice" ? (
        <>
          <SetupOption
            icon={<CloudIcon className="h-5 w-5" />}
            title="Yandex Cloud"
            description="Import all available chat models from a folder with one API key."
            onClick={() => setMode("yandex")}
          />
          <SetupOption
            icon={<KeyIcon className="h-5 w-5" />}
            title="Configure manually"
            description="Choose one model from any provider or connect a local server."
            onClick={() => setMode("manual")}
          />
          {!usesJson && (
            <SetupOption
              icon={<RectangleStackIcon className="h-5 w-5" />}
              title="Add provider presets"
              description="Add a group of models from one provider to a YAML profile."
              onClick={() => setMode("presets")}
            />
          )}
          <SetupOption
            icon={<ShieldCheckIcon className="h-5 w-5" />}
            title="Restore profile"
            description="Import a .xynapse folder, config.yaml, config.json, account.json, profile.json, environment.env or an older .enc backup."
            onClick={() => messenger.post("xynapse/importProfile", undefined)}
          />
        </>
      ) : (
        <Button
          type="button"
          className="m-0 inline-flex items-center gap-1"
          variant="ghost"
          disabled={busy}
          onClick={() => setMode("choice")}
        >
          <ChevronLeftIcon className="h-4 w-4" aria-hidden="true" />
          Connection options
        </Button>
      )}
      {mode === "yandex" && (
        <YandexCloudForm onDone={finishOnboarding} onBusyChange={setBusy} />
      )}
      {(mode === "manual" || (mode === "presets" && usesJson)) && (
        <SingleModelForm {...step} />
      )}
      {mode === "presets" && !usesJson && (
        <>
          <p className="text-description text-sm">
            Choose one provider for your local YAML profile. For JSON profiles,
            use Configure manually.
          </p>
          <ModelSelectionListbox
            label="Provider"
            value={provider}
            onChange={setProvider}
            options={presets}
            disabled={busy}
          />
          <PresetForm key={provider.id} provider={provider} {...step} />
        </>
      )}
    </div>
  );
}
