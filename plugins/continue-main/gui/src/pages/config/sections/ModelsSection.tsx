import { ModelRole } from "@xynapse/config-yaml";
import { ModelDescription } from "core";
import Shortcut from "../../../components/gui/Shortcut";
import { useEditModel } from "../../../components/mainInput/Lump/useEditBlock";
import { modelValue } from "../../../components/modelSelection/modelOptions";
import { Card, Divider } from "../../../components/ui";
import { useAuth } from "../../../context/Auth";
import { AddModelForm } from "../../../forms/AddModelForm";
import { useAppDispatch, useAppSelector } from "../../../redux/hooks";
import { setDialogMessage, setShowDialog } from "../../../redux/slices/uiSlice";
import { updateSelectedModelByRole } from "../../../redux/thunks/updateSelectedModelByRole";
import { isJetBrains } from "../../../util";
import { ConfigHeader } from "../components/ConfigHeader";
import { ModelRoleRow } from "../components/ModelRoleRow";

export function ModelsSection() {
  const { selectedProfile } = useAuth();
  const dispatch = useAppDispatch();

  const config = useAppSelector((state) => state.config.config);
  const jetbrains = isJetBrains();

  function handleRoleUpdate(role: ModelRole, model: ModelDescription) {
    void dispatch(
      updateSelectedModelByRole({
        role,
        selectedProfile,
        modelTitle: modelValue(model),
      }),
    );
  }

  const handleConfigureModel = useEditModel();

  function handleAddModel(targetRole: "chat" | "edit" = "chat") {
    dispatch(setShowDialog(true));
    dispatch(
      setDialogMessage(
        <AddModelForm
          targetRole={targetRole}
          onDone={() => {
            dispatch(setShowDialog(false));
          }}
        />,
      ),
    );
  }

  return (
    <div className="space-y-4">
      <ConfigHeader
        title="Models"
        subtext="Choose a model for each task. Use the gear to edit its configuration."
        onAddClick={() => handleAddModel()}
        addButtonTooltip="Add model"
      />

      <Card>
        <ModelRoleRow
          role="chat"
          displayName="Chat"
          shortcut={
            <span className="text-2xs text-description-muted">
              (<Shortcut>{`cmd ${jetbrains ? "J" : "L"}`}</Shortcut>)
            </span>
          }
          description={
            <span>
              Used in Xynapse chat for Chat, Plan, Edit and Full modes.
            </span>
          }
          models={config.modelsByRole.chat}
          selectedModel={config.selectedModelByRole.chat ?? undefined}
          onSelect={(model) => handleRoleUpdate("chat", model)}
          onConfigure={handleConfigureModel}
          onSetup={() => handleAddModel("chat")}
        />

        {/* Jetbrains has a model selector inline */}
        {!jetbrains && (
          <>
            <Divider />
            <ModelRoleRow
              role="edit"
              displayName="Edit"
              shortcut={
                <span className="text-2xs text-description-muted">
                  (<Shortcut>cmd I</Shortcut>)
                </span>
              }
              description={<span>Used for inline edits to selected code.</span>}
              models={config.modelsByRole.edit}
              selectedModel={config.selectedModelByRole.edit ?? undefined}
              onSelect={(model) => handleRoleUpdate("edit", model)}
              onConfigure={handleConfigureModel}
              onSetup={() => handleAddModel("edit")}
            />
          </>
        )}
      </Card>
    </div>
  );
}
