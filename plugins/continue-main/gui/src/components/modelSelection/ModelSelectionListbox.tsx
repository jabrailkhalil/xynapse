import {
  Combobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from "@headlessui/react";
import {
  CheckIcon,
  ChevronUpDownIcon,
  CubeIcon,
} from "@heroicons/react/24/outline";
import { useId, useState } from "react";
import type { DisplayInfo } from "../../pages/AddNewModel/configs/models";

interface Choice extends DisplayInfo {
  id: string;
}

interface Props<T extends Choice> {
  label: string;
  value: T;
  onChange: (choice: T) => void;
  options: T[];
  recommended?: T[];
  showId?: boolean;
  disabled?: boolean;
}

function ChoiceIcon({ item }: { item: Choice }) {
  return item.icon && window.vscMediaUrl ? (
    <img
      alt=""
      src={`${window.vscMediaUrl}/logos/${item.icon}`}
      className="h-4 w-4 shrink-0 object-contain"
    />
  ) : (
    <CubeIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
  );
}

/** Search by catalog ID or label, keeping look-alike providers distinct. */
export default function ModelSelectionListbox<T extends Choice>({
  label,
  value,
  options,
  recommended = [],
  onChange,
  disabled,
  showId,
}: Props<T>) {
  const id = useId();
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = (item: T) =>
    `${item.title} ${item.id}`.toLowerCase().includes(term);
  const groups = [
    { name: "Recommended", items: recommended.filter(matches) },
    { name: "All other providers", items: options.filter(matches) },
  ].filter((group) => group.items.length > 0);

  return (
    <Combobox
      value={value}
      by="id"
      disabled={disabled}
      onChange={(item: T | null) => {
        if (item) onChange(item);
      }}
      onClose={() => setQuery("")}
    >
      <div>
        <label htmlFor={id} className="mb-1 block text-sm font-medium">
          {label}
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center">
            <ChoiceIcon item={value} />
          </span>
          <ComboboxInput
            id={id}
            className="bg-input text-foreground border-command-border focus:border-command-border-focus box-border w-full rounded border border-solid py-2 pl-8 pr-8 text-sm"
            displayValue={(item: T) => item?.title ?? ""}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={(event) => event.target.select()}
            autoComplete="off"
            spellCheck={false}
          />
          <ComboboxButton
            type="button"
            aria-label={`Choose ${label.toLowerCase()}`}
            className="text-description absolute inset-y-0 right-0 flex cursor-pointer items-center border-0 bg-transparent px-2"
          >
            <ChevronUpDownIcon className="h-4 w-4" aria-hidden="true" />
          </ComboboxButton>
        </div>
      </div>
      <ComboboxOptions
        anchor="bottom start"
        className="bg-input text-foreground border-command-border z-[200000] max-h-[35vh] w-[var(--input-width)] overflow-auto rounded border border-solid py-1 shadow-md [--anchor-gap:4px]"
      >
        {!groups.length && (
          <div className="text-description px-3 py-2 text-sm">No matches</div>
        )}
        {groups.map(({ name, items }) => (
          <div key={name}>
            {groups.length > 1 && (
              <div className="text-description-muted px-3 py-1 text-xs">
                {name}
              </div>
            )}
            {items.map((item) => (
              <ComboboxOption
                key={item.id}
                value={item}
                className="data-[focus]:bg-list-active data-[focus]:text-list-active-foreground flex cursor-pointer items-center gap-2 px-3 py-2 text-sm"
              >
                <ChoiceIcon item={item} />
                <span className="min-w-0 flex-1 break-words">
                  {item.title}
                  {showId && item.id && item.title !== item.id && (
                    <small className="block break-all opacity-80">
                      {item.id}
                    </small>
                  )}
                </span>
                {item.id === value.id && (
                  <CheckIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </ComboboxOption>
            ))}
          </div>
        ))}
      </ComboboxOptions>
    </Combobox>
  );
}
