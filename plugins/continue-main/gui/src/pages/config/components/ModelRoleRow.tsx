import { ModelRole } from "@xynapse/config-yaml";
import { Cog6ToothIcon } from "@heroicons/react/24/outline";
import { ModelDescription } from "core";
import { ReactNode } from "react";
import { ToolTip } from "../../../components/gui/Tooltip";
import { Button } from "../../../components/ui";
import ModelRoleSelector from "./ModelRoleSelector";

interface ModelRoleRowProps {
  role: ModelRole;
  displayName: string;
  description: string | ReactNode;
  models: ModelDescription[];
  selectedModel: ModelDescription | undefined;
  onSelect: (model: ModelDescription) => void;
  onConfigure: (model: ModelDescription | null) => void;
  onSetup: () => void;
  shortcut?: ReactNode;
}

export function ModelRoleRow({
  role,
  displayName,
  description,
  models,
  selectedModel,
  onSelect,
  onConfigure,
  onSetup,
  shortcut,
}: ModelRoleRowProps) {
  return (
    <div className="py-5 first:pt-0 last:pb-0" data-model-role={role}>
      <div className="mb-2">
        <div className="flex items-center gap-2">
          <span className="text-base font-medium">{displayName}</span>
          {shortcut && shortcut}
        </div>
        <p className="text-description mt-1 text-xs">{description}</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <ModelRoleSelector
            displayName={displayName}
            models={models}
            selectedModel={selectedModel ?? null}
            onSelect={onSelect}
            onSetup={onSetup}
          />
        </div>
        {models.length > 0 && (
          <ToolTip content="Open model settings">
            <Button
              aria-label={`Open ${displayName} model settings`}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onConfigure(selectedModel ?? models[0] ?? null)}
              className="text-description hover:enabled:text-foreground my-0 h-6 w-6 p-0"
            >
              <Cog6ToothIcon className="h-4 w-4 flex-shrink-0" />
            </Button>
          </ToolTip>
        )}
      </div>
    </div>
  );
}
