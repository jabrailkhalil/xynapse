import { useState } from "react";
import { Button } from "../components/ui";
import { SingleModelForm } from "../pages/AddNewModel/SingleModelForm";
import { YandexCloudForm } from "./YandexCloudForm";

interface AddModelFormProps {
  onDone: () => void;
  hideFreeTrialLimitMessage?: boolean;
  initialProviderId?: string;
  targetRole?: "chat" | "edit";
}

export function AddModelForm({
  onDone,
  initialProviderId,
  targetRole,
}: AddModelFormProps) {
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(
    !!initialProviderId || targetRole === "edit",
  );
  return (
    <div className="mx-auto box-border w-full max-w-md p-4">
      <h2 className="m-0 text-xl">Connect models</h2>
      <div
        role="group"
        aria-label="Connection options"
        className="bg-input my-4 grid grid-cols-2 gap-1 rounded-lg p-1"
      >
        <Button
          type="button"
          className="m-0 py-2"
          disabled={busy}
          variant={manual ? "ghost" : "primary"}
          aria-pressed={!manual}
          onClick={() => setManual(false)}
        >
          Yandex Cloud
        </Button>
        <Button
          type="button"
          className="m-0 py-2"
          disabled={busy}
          variant={manual ? "primary" : "ghost"}
          aria-pressed={manual}
          onClick={() => setManual(true)}
        >
          Single model
        </Button>
      </div>
      {manual ? (
        <SingleModelForm
          initialProviderId={initialProviderId}
          targetRole={targetRole}
          onDone={onDone}
          busy={busy}
          onBusyChange={setBusy}
        />
      ) : (
        <YandexCloudForm onDone={onDone} onBusyChange={setBusy} />
      )}
    </div>
  );
}

export default AddModelForm;
