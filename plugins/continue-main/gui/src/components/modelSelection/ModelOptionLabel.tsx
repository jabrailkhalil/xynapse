import { CheckIcon } from "@heroicons/react/24/outline";
import { ModelIcon } from "./ModelIcon";
import type { ModelOption } from "./modelOptions";

export function ModelOptionLabel({
  option,
  selected,
}: {
  option: ModelOption;
  selected?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 py-0.5">
      <ModelIcon model={option.model} provider={option.provider} />
      <div className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words" title={option.title}>
          {option.title}
        </span>
        <span className="block break-words text-xs opacity-80">
          {[
            option.providerLabel,
            option.detected ? "Autodetected" : "",
            option.problem,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {selected && (
        <CheckIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
    </div>
  );
}
