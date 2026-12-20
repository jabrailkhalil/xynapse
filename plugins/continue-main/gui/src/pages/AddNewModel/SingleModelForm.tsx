import { ArrowPathIcon } from "@heroicons/react/24/outline";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Input } from "../../components";
import { configurationProblem } from "../../components/modelSelection/modelOptions";
import ModelSelectionListbox from "../../components/modelSelection/ModelSelectionListbox";
import { Button } from "../../components/ui";
import { useAuth } from "../../context/Auth";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { updateSelectedModelByRole } from "../../redux/thunks/updateSelectedModelByRole";
import { ConnectionFields, ProviderLink } from "./ConnectionFields";
import {
  buildModel,
  initialValues,
  isCodestral,
  modelChoices,
  modelTitle,
  otherProviders,
  providerChoices,
  recommended,
  type ModelChoice,
  type ProviderChoice,
} from "./modelConnection";

interface SingleModelProps {
  initialProviderId?: string;
  targetRole?: "chat" | "edit";
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
}

interface SavedModel {
  role: "chat" | "edit";
  provider: string;
  model: string;
  title: string;
  select: boolean;
}

function OpenLocalProfile() {
  const messenger = useContext(IdeMessengerContext);
  return (
    <button
      type="button"
      className="text-description hover:text-foreground cursor-pointer border-0 bg-transparent p-0 text-xs underline"
      onClick={() =>
        messenger.post("config/openProfile", { profileId: "local" })
      }
    >
      Open local profile
    </button>
  );
}

function SavedConnection({
  saved,
  onDone,
}: {
  saved: SavedModel;
  onDone: () => void;
}) {
  const dispatch = useAppDispatch();
  const { selectedProfile } = useAuth();
  const models = useAppSelector(
    (state) => state.config.config.modelsByRole[saved.role],
  );
  const selected = useAppSelector(
    (state) => state.config.config.selectedModelByRole[saved.role],
  );
  const roleLabel = saved.role === "edit" ? "Edit" : "Chat";
  const requested = useRef(false);
  const match = models.find(
    (item) =>
      item.title === saved.title &&
      item.model === saved.model &&
      item.provider === saved.provider &&
      !configurationProblem(item),
  );

  // addModel returns before the host reloads the config. The selection thunk
  // looks up the title in Redux, so dispatch only after the new row arrives.
  useEffect(() => {
    if (
      !saved.select ||
      !match ||
      selectedProfile?.id !== "local" ||
      requested.current
    )
      return;
    requested.current = true;
    if (selected?.title !== match.title) {
      void dispatch(
        updateSelectedModelByRole({
          selectedProfile,
          role: saved.role,
          modelTitle: match.title,
        }),
      );
    }
  }, [saved, match, selected, selectedProfile, dispatch]);

  return (
    <div className="space-y-3">
      <div
        role="status"
        className="border-border rounded-lg border border-solid p-3"
      >
        <h3 className="m-0 text-base">Saved to the local profile</h3>
        <p className="text-description mb-0 break-words text-sm">
          {saved.model === "AUTODETECT"
            ? `Choose a discovered model in ${roleLabel} once the server responds.`
            : match &&
              selected?.title === match.title &&
              selectedProfile?.id === "local"
            ? `${match.title} is selected for ${roleLabel}.`
            : `Choose the model in ${roleLabel} once the local profile refreshes.`}
        </p>
      </div>
      <OpenLocalProfile />
      <Button type="button" className="w-full" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

interface EditorProps {
  provider: ProviderChoice;
  role: "chat" | "edit";
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onSaved: (saved: SavedModel) => void;
}

function ModelEditor({
  provider,
  role,
  busy,
  onBusyChange,
  onSaved,
}: EditorProps) {
  const messenger = useContext(IdeMessengerContext);
  const { selectedProfile } = useAuth();
  const models = useAppSelector(
    (state) => state.config.config.modelsByRole[role],
  );
  const choices = useMemo(() => modelChoices(provider), [provider]);
  const [choice, setChoice] = useState(choices[0]);
  const [customId, setCustomId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [values, setValues] = useState(() => initialValues(provider));
  const [autoSelect, setAutoSelect] = useState(true);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const model = buildModel(provider, choice, customId, displayName, values);
  const codestral = isCodestral(provider, choice.id || customId.trim());
  const canSelect =
    selectedProfile?.id === "local" &&
    model?.model !== "AUTODETECT" &&
    !models.some((entry) => entry.title === model?.title);

  function choose(next: ModelChoice, nextId = "") {
    if (codestral !== isCodestral(provider, next.id || nextId.trim())) {
      setValues({ ...values, apiKey: "" });
    }
    setChoice(next);
    setCustomId(nextId);
    setFailed(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!model || busy || pending.current) return;
    pending.current = true;
    onBusyChange(true);
    setFailed(false);
    try {
      const result = await messenger.request("config/addModel", { model });
      if (result.status !== "success") {
        setFailed(true);
        return;
      }
      onSaved({
        title: model.title,
        provider: model.provider,
        model: model.model,
        role,
        select: canSelect && autoSelect,
      });
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      onBusyChange(false);
    }
  }

  return (
    <form onSubmit={save} aria-label="Add one model" aria-busy={busy}>
      <fieldset disabled={busy} className="m-0 min-w-0 space-y-4 border-0 p-0">
        {choices.length > 1 && (
          <ModelSelectionListbox
            label="Model"
            value={choice}
            options={choices}
            onChange={(next) => choose(next)}
            disabled={busy}
            showId
          />
        )}
        {choice.id ? (
          <p className="text-description-muted !mt-1 break-all text-xs">
            {choice.id === "AUTODETECT"
              ? "Discover available models from this server."
              : choice.id}
          </p>
        ) : (
          <label className="block text-sm font-medium">
            Model ID
            <Input
              value={customId}
              autoComplete="off"
              aria-required="true"
              spellCheck={false}
              placeholder="Exact ID from your provider"
              onChange={(event) => choose(choice, event.target.value)}
            />
          </label>
        )}
        <label className="block text-sm font-medium">
          Display name
          <Input
            placeholder={
              modelTitle(provider, choice, customId) ||
              "Defaults to the model ID"
            }
            value={displayName}
            autoComplete="off"
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>
        <ConnectionFields
          provider={provider}
          values={values}
          onChange={setValues}
          codestral={codestral}
          includeOptions
        />
        {canSelect && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={autoSelect}
              onChange={(event) => setAutoSelect(event.target.checked)}
            />
            Use for {role === "edit" ? "Edit" : "Chat"} after saving
          </label>
        )}
        {failed && (
          <p role="alert" className="text-error text-sm">
            Could not save this model. Check the local profile and try again.
          </p>
        )}
        <Button
          type="submit"
          className="flex w-full items-center justify-center gap-2 py-2"
          disabled={!model || busy}
        >
          {busy && (
            <ArrowPathIcon
              className="h-4 w-4 animate-spin"
              aria-hidden="true"
            />
          )}
          {busy ? "Saving…" : "Save model"}
        </Button>
        <p className="text-description-muted !mt-1 text-xs leading-5">
          Settings and credentials are stored in the local Xynapse profile.{" "}
          <OpenLocalProfile />
        </p>
      </fieldset>
    </form>
  );
}

export function SingleModelForm({
  initialProviderId,
  targetRole = "chat",
  busy,
  onBusyChange,
  onDone,
}: SingleModelProps) {
  const [provider, setProvider] = useState(
    () =>
      providerChoices.find((p) => p.id === initialProviderId) ?? recommended[0],
  );
  const [saved, setSaved] = useState<SavedModel>();
  if (saved) return <SavedConnection saved={saved} onDone={onDone} />;
  return (
    <div className="space-y-4">
      <ModelSelectionListbox
        label="Provider"
        value={provider}
        recommended={recommended}
        options={otherProviders}
        onChange={setProvider}
        disabled={busy}
      />
      {provider.downloadUrl && (
        <ProviderLink
          label={`Install ${provider.title}`}
          url={provider.downloadUrl}
        />
      )}
      {provider.id === "openrouter" && (
        <ProviderLink
          label="Browse OpenRouter models"
          url="https://openrouter.ai/models"
        />
      )}
      <ModelEditor
        key={provider.id}
        role={targetRole}
        provider={provider}
        busy={busy}
        onBusyChange={onBusyChange}
        onSaved={setSaved}
      />
    </div>
  );
}
