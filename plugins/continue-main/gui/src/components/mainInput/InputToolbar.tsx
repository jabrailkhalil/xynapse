import {
  AtSymbolIcon,
  BeakerIcon,
  LightBulbIcon as LightBulbIconOutline,
  PhotoIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import { LightBulbIcon as LightBulbIconSolid } from "@heroicons/react/24/solid";
import type { Editor } from "@tiptap/core";
import {
  modelSupportsImages,
  modelSupportsReasoning,
} from "core/llm/autodetect";
import { memo, useContext, useRef } from "react";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { selectUseActiveFile } from "../../redux/selectors";
import { selectSelectedChatModel } from "../../redux/slices/configSlice";
import { setHasReasoningEnabled } from "../../redux/slices/sessionSlice";
import { setDialogMessage, setShowDialog } from "../../redux/slices/uiSlice";
import { exitEdit } from "../../redux/thunks/edit";
import { getMetaKeyLabel, isMetaEquivalentKeyPressed } from "../../util";
import { ArchitecturePlanner } from "../architecture/ArchitecturePlanner";
import CouncilDialog, { CouncilConfig } from "../council/CouncilDialog";
import { ToolTip } from "../gui/Tooltip";
import {
  planningPreviewOnly,
  hasBuiltinPlanner,
  type PlannerInputModifiers,
} from "./TipTapEditor/utils/planningInput";
import ModelSelect from "../modelSelection/ModelSelect";
import { ModeSelect } from "../ModeSelect";
import { Button } from "../ui";
import { useFontSize } from "../ui/font";
import ContextStatus from "./ContextStatus";
import HoverItem from "./InputToolbar/HoverItem";

export interface ToolbarOptions {
  hideUseCodebase?: boolean;
  hideImageUpload?: boolean;
  hideAddContext?: boolean;
  enterText?: string;
  hideSelectModel?: boolean;
}

interface InputToolbarProps {
  editor: Editor | null;
  onEnter?: (modifiers: PlannerInputModifiers) => void;
  onAddContextItem?: () => void;
  onClick?: () => void;
  onImageFileSelected?: (file: File) => void;
  hidden?: boolean;
  activeKey: string | null;
  toolbarOptions?: ToolbarOptions;
  disabled?: boolean;
  isMainInput?: boolean;
}

function InputToolbar(props: InputToolbarProps) {
  const dispatch = useAppDispatch();
  const ideMessenger = useContext(IdeMessengerContext);
  const { editor } = props;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const defaultModel = useAppSelector(selectSelectedChatModel);
  const sessionId = useAppSelector((state) => state.session.id);
  const useActiveFile = useAppSelector(selectUseActiveFile);
  const isInEdit = useAppSelector((store) => store.session.isInEdit);
  const codeToEdit = useAppSelector((store) => store.editModeState.codeToEdit);
  const hasReasoningEnabled = useAppSelector(
    (store) => store.session.hasReasoningEnabled,
  );
  const slashCommands = useAppSelector(
    (state) => state.config.config.slashCommands ?? [],
  );
  const hasCouncil = hasBuiltinPlanner(slashCommands, "council");
  const hasBvc = hasBuiltinPlanner(slashCommands);
  // A fresh profile can have neither a Chat model nor a registered /bvc.
  // Its local map editor needs no command. Leave custom commands untouched.
  const offlinePlanner =
    !defaultModel && !slashCommands.some((command) => command.name === "bvc");
  const previewOnly = useAppSelector((state) =>
    planningPreviewOnly(state.session.mode),
  );
  const isEnterDisabled =
    props.disabled || (isInEdit && codeToEdit.length === 0);

  const supportsImages =
    defaultModel &&
    modelSupportsImages(
      defaultModel.provider,
      defaultModel.model,
      defaultModel.title,
      defaultModel.capabilities,
    );

  const supportsReasoning = modelSupportsReasoning(defaultModel);

  const openPlanner = (mode: "bvc" | "council") => {
    const readOnly =
      previewOnly ||
      slashCommands.find((c) => c.name === mode)?.params?.bvcPreviewOnly ===
        true;
    const close = () => {
      dispatch(setShowDialog(false));
      dispatch(setDialogMessage(undefined));
    };
    const submit = ({ task, ...configuration }: CouncilConfig) => {
      if (!editor || editor.isDestroyed || !task.trim()) return;
      close();
      editor.commands.insertPrompt({
        title: mode,
        description: mode === "council" ? "Council" : "BVC",
        content: JSON.stringify(configuration),
      });
      // Preserve existing context. A separate paragraph keeps the draft
      // and the new task distinct and treats any markup as literal text.
      editor.commands.insertContent({
        type: "paragraph",
        content: [{ type: "text", text: task }],
      });
      queueMicrotask(() => {
        if (!editor.isDestroyed)
          props.onEnter?.({
            useCodebase: false,
            noContext: !useActiveFile,
            planningPreviewOnly: readOnly,
          });
      });
    };
    dispatch(
      setDialogMessage(
        <CouncilDialog
          mode={mode}
          previewOnly={readOnly}
          onClose={close}
          onSubmit={submit}
        />,
      ),
    );
    dispatch(setShowDialog(true));
  };

  const smallFont = useFontSize(-2);
  const tinyFont = useFontSize(-3);

  return (
    <>
      <div
        onClick={props.onClick}
        className={`find-widget-skip bg-vsc-input-background flex min-w-0 select-none flex-row flex-wrap items-center justify-between gap-1 pt-1 ${
          props.hidden
            ? "pointer-events-none h-0 cursor-default opacity-0"
            : "pointer-events-auto mt-2 cursor-text opacity-100"
        }`}
        style={{
          fontSize: smallFont,
        }}
      >
        <div className="xs:gap-1.5 flex min-w-0 flex-row flex-wrap items-center gap-1">
          {!isInEdit && (
            <ToolTip place="top" content="Select Mode">
              <HoverItem className="!p-0">
                <ModeSelect />
              </HoverItem>
            </ToolTip>
          )}
          <ToolTip place="top" content="Select Model">
            <HoverItem className="!p-0">
              <ModelSelect />
            </HoverItem>
          </ToolTip>
          {props.isMainInput && (
            <ArchitecturePlanner
              key={sessionId}
              editor={editor}
              hidden={isInEdit || (!hasBvc && !offlinePlanner)}
              disabled={props.disabled}
            />
          )}
          {!isInEdit &&
            (["council", "bvc"] as const).map((mode) => {
              if (!(mode === "bvc" ? hasBvc : hasCouncil)) return null;
              const label = mode === "bvc" ? "BVC" : "Council";
              const Icon = mode === "bvc" ? BeakerIcon : UserGroupIcon;
              return (
                <ToolTip key={mode} place="top" content={label}>
                  <button
                    type="button"
                    aria-label={label}
                    className="text-description hover:text-foreground focus-visible:border-border-focus cursor-pointer rounded border border-solid border-transparent bg-transparent px-1 py-0.5 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() => openPlanner(mode)}
                    disabled={
                      !editor ||
                      !defaultModel ||
                      !props.onEnter ||
                      props.disabled
                    }
                  >
                    <Icon className="block h-3 w-3" />
                  </button>
                </ToolTip>
              );
            })}
          <div className="xs:flex text-description -mb-1 hidden items-center transition-colors duration-200">
            {props.toolbarOptions?.hideImageUpload ||
              (supportsImages && (
                <>
                  <input
                    type="file"
                    ref={fileInputRef}
                    style={{ display: "none" }}
                    accept=".jpg,.jpeg,.png,.gif,.svg,.webp"
                    onChange={(e) => {
                      const files = e.target?.files ?? [];
                      for (const file of files) {
                        props.onImageFileSelected?.(file);
                      }
                      if (fileInputRef.current) {
                        fileInputRef.current.value = "";
                      }
                    }}
                  />

                  <ToolTip place="top" content="Attach Image">
                    <HoverItem className="">
                      <PhotoIcon
                        className="h-3 w-3 hover:brightness-125"
                        onClick={(e) => {
                          fileInputRef.current?.click();
                        }}
                      />
                    </HoverItem>
                  </ToolTip>
                </>
              ))}
            {props.toolbarOptions?.hideAddContext || (
              <ToolTip place="top" content="Attach Context">
                <HoverItem onClick={props.onAddContextItem}>
                  <AtSymbolIcon className="h-3 w-3 hover:brightness-125" />
                </HoverItem>
              </ToolTip>
            )}
            {supportsReasoning && (
              <HoverItem
                onClick={() =>
                  dispatch(setHasReasoningEnabled(!hasReasoningEnabled))
                }
              >
                <ToolTip
                  place="top"
                  content={
                    hasReasoningEnabled
                      ? "Disable model reasoning"
                      : "Enable model reasoning"
                  }
                >
                  {hasReasoningEnabled ? (
                    <LightBulbIconSolid className="h-3 w-3 brightness-200 hover:brightness-150" />
                  ) : (
                    <LightBulbIconOutline className="h-3 w-3 hover:brightness-150" />
                  )}
                </ToolTip>
              </HoverItem>
            )}
          </div>
        </div>

        <div
          className="text-description ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap"
          style={{
            fontSize: tinyFont,
          }}
        >
          {!isInEdit && <ContextStatus />}
          {!props.toolbarOptions?.hideUseCodebase && !isInEdit && (
            <div className="hidden transition-colors duration-200 hover:underline md:flex">
              <HoverItem
                className={
                  props.activeKey === "Meta" ||
                  props.activeKey === "Control" ||
                  props.activeKey === "Alt"
                    ? "underline"
                    : ""
                }
                onClick={() =>
                  props.onEnter?.({
                    useCodebase: false,
                    noContext: useActiveFile,
                  })
                }
              >
                <ToolTip
                  place="top-end"
                  content={`${
                    useActiveFile
                      ? "Send Without Active File"
                      : "Send With Active File"
                  } (${getMetaKeyLabel()}⏎)`}
                >
                  <span>
                    {getMetaKeyLabel()}⏎{" "}
                    {useActiveFile ? "No active file" : "Active file"}
                  </span>
                </ToolTip>
              </HoverItem>
            </div>
          )}
          {isInEdit && (
            <HoverItem
              className="hidden hover:underline sm:flex"
              onClick={async () => {
                void dispatch(exitEdit({}));
                ideMessenger.post("focusEditor", undefined);
              }}
            >
              <span>
                <i>Esc</i> to exit Edit
              </span>
            </HoverItem>
          )}
          <ToolTip place="top" content="Send (⏎)">
            <Button
              variant={props.isMainInput ? "primary" : "secondary"}
              size="sm"
              data-testid="submit-input-button"
              onClick={async (e) => {
                if (props.onEnter) {
                  props.onEnter({
                    useCodebase: false,
                    noContext: useActiveFile
                      ? isMetaEquivalentKeyPressed(e as any) || e.altKey
                      : !(isMetaEquivalentKeyPressed(e as any) || e.altKey),
                  });
                }
              }}
              disabled={isEnterDisabled}
            >
              <span className="hidden md:inline">
                ⏎ {props.toolbarOptions?.enterText ?? "Enter"}
              </span>
              <span className="md:hidden">⏎</span>
            </Button>
          </ToolTip>
        </div>
      </div>
    </>
  );
}

function shallowToolbarOptionsEqual(a?: ToolbarOptions, b?: ToolbarOptions) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.hideAddContext === b.hideAddContext &&
    a.hideImageUpload === b.hideImageUpload &&
    a.hideUseCodebase === b.hideUseCodebase &&
    a.hideSelectModel === b.hideSelectModel &&
    a.enterText === b.enterText
  );
}

export default memo(
  InputToolbar,
  (prev, next) =>
    prev.editor === next.editor &&
    prev.hidden === next.hidden &&
    prev.disabled === next.disabled &&
    prev.isMainInput === next.isMainInput &&
    prev.activeKey === next.activeKey &&
    shallowToolbarOptionsEqual(prev.toolbarOptions, next.toolbarOptions),
);
