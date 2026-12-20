import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { useContext, useId, useState } from "react";
import { Input } from "../../components";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import type { InputDescriptor, ProviderInfo } from "./configs/providers";
import {
  connectionError,
  connectionFields,
  type ConnectionValues,
} from "./modelConnection";

export function ProviderLink({ url, label }: { url: string; label: string }) {
  const messenger = useContext(IdeMessengerContext);
  return (
    <button
      type="button"
      className="text-description hover:text-foreground inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs underline"
      onClick={() => messenger.post("openUrl", url)}
    >
      {label}
      <ArrowTopRightOnSquareIcon className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

interface FieldProps {
  field: InputDescriptor;
  value: string;
  onChange: (value: string) => void;
  keyUrl?: string;
}

function ConnectionInput({ field, value, onChange, keyUrl }: FieldProps) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const secret = field.key === "apiKey";
  const error = touched || value ? connectionError(field, value) : undefined;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {secret ? "API key" : field.label}
        </label>
        {!field.required && (
          <span className="text-description-muted text-xs">Optional</span>
        )}
        {secret && keyUrl && <ProviderLink label="Get API key" url={keyUrl} />}
      </div>
      <Input
        id={id}
        type={
          secret ? "password" : field.inputType === "number" ? "number" : "text"
        }
        autoComplete="off"
        spellCheck={false}
        aria-required={!!field.required}
        aria-invalid={!!error}
        aria-describedby={error ? id + "-error" : undefined}
        min={field.min}
        max={field.max}
        step={field.step}
        placeholder={field.placeholder}
        value={value}
        onBlur={() => setTouched(true)}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && (
        <span id={id + "-error"} className="text-error text-xs">
          {error}
        </span>
      )}
    </div>
  );
}

interface FieldsProps {
  provider: ProviderInfo;
  values: ConnectionValues;
  onChange: (values: ConnectionValues) => void;
  codestral?: boolean;
  includeOptions?: boolean;
}

export function ConnectionFields({
  provider,
  values,
  onChange,
  codestral,
  includeOptions,
}: FieldsProps) {
  const fields = connectionFields(provider);
  const render = (field: InputDescriptor) => (
    <ConnectionInput
      key={field.key}
      field={field}
      value={values[field.key] ?? ""}
      onChange={(next) => onChange({ ...values, [field.key]: next })}
      keyUrl={
        codestral ? "https://console.mistral.ai/codestral" : provider.apiKeyUrl
      }
    />
  );
  const numeric = fields.filter((f) => f.inputType === "number");
  return (
    <>
      {codestral && (
        <p className="text-description m-0 text-xs">
          Codestral uses a separate key from other Mistral models.
        </p>
      )}
      {fields.filter((f) => f.inputType !== "number").map(render)}
      {includeOptions && numeric.length > 0 && (
        <details>
          <summary className="text-description cursor-pointer text-sm">
            Generation settings
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {numeric.map(render)}
          </div>
        </details>
      )}
    </>
  );
}
