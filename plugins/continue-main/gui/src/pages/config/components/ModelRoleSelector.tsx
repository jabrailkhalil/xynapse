import { ChevronUpDownIcon, PlusIcon } from "@heroicons/react/24/outline";
import type { ModelDescription } from "core";
import { useMemo } from "react";
import { ModelIcon } from "../../../components/modelSelection/ModelIcon";
import { ModelOptionLabel } from "../../../components/modelSelection/ModelOptionLabel";
import {
  modelOptions,
  modelValue,
  type ModelOption,
} from "../../../components/modelSelection/modelOptions";
import {
  Button,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "../../../components/ui";

interface ModelRoleSelectorProps {
  models: ModelDescription[];
  selectedModel: ModelDescription | null;
  onSelect: (model: ModelDescription) => void;
  displayName: string;
  onSetup: () => void;
}

export default function ModelRoleSelector({
  models,
  selectedModel,
  onSelect,
  displayName,
  onSetup,
}: ModelRoleSelectorProps) {
  const options = useMemo(() => modelOptions(models), [models]);
  const selected = options.find(
    (item) =>
      item.value === modelValue(selectedModel) &&
      (!selectedModel?.provider || item.provider === selectedModel.provider),
  );
  const ready = options.some((item) => !item.problem);
  const title =
    selected?.title ??
    (ready ? `Select ${displayName} model` : "Check model settings");

  if (!options.length) {
    return (
      <Button
        type="button"
        variant="outline"
        className="m-0 flex w-full items-center gap-2 py-2"
        onClick={onSetup}
      >
        <PlusIcon className="h-4 w-4" aria-hidden="true" />
        Add {displayName} model
      </Button>
    );
  }

  return (
    <Listbox
      value={selected ?? null}
      onChange={(option: ModelOption | null) => {
        if (!option || option.problem || option === selected) return;
        const next = models.find((m) => modelValue(m) === option.value);
        if (next) onSelect(next);
      }}
    >
      <div className="relative">
        <ListboxButton
          aria-label={`${displayName} model, ${title}`}
          className="bg-input border-command-border hover:bg-list-active hover:text-list-active-foreground w-full justify-between rounded border px-2 py-2"
        >
          <ModelIcon model={selected?.model} provider={selected?.provider} />
          <span className="min-w-0 flex-1 truncate text-sm" title={title}>
            {title}
          </span>
          <ChevronUpDownIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        </ListboxButton>
        <ListboxOptions className="box-border max-h-[45vh] w-[var(--button-width)] min-w-[min(95vw,10rem)] max-w-[95vw] py-1">
          {options.map((option, index) => (
            <ListboxOption
              key={`${option.value}-${index}`}
              value={option}
              disabled={!!option.problem}
              className="data-[focus]:bg-list-active data-[focus]:text-list-active-foreground"
            >
              <ModelOptionLabel
                option={option}
                selected={option === selected}
              />
            </ListboxOption>
          ))}
        </ListboxOptions>
        {(selected?.problem || !ready) && (
          <div className="text-description mt-1 text-xs" role="status">
            {selected?.problem ?? "No configured model is ready"}. Open model
            settings to fix this.
          </div>
        )}
      </div>
    </Listbox>
  );
}
