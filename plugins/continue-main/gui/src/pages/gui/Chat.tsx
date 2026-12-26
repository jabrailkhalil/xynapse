import {
  ArrowLeftIcon,
  ChatBubbleOvalLeftIcon,
} from "@heroicons/react/24/outline";
import { Editor, JSONContent } from "@tiptap/react";
import { ChatHistoryItem, InputModifiers } from "core";
import { getSystemMessageWithRules } from "core/llm/rules/getSystemMessageWithRules";
import {
  renderChatMessage,
  renderContextItems,
} from "core/util/messageContent";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ErrorBoundary } from "react-error-boundary";
import styled from "styled-components";
import { Button, lightGray, vscBackground } from "../../components";
import { useFindWidget } from "../../components/find/FindWidget";
import TimelineItem from "../../components/gui/TimelineItem";
import { NewSessionButton } from "../../components/mainInput/belowMainInput/NewSessionButton";
import ThinkingBlockPeek from "../../components/mainInput/belowMainInput/ThinkingBlockPeek";
import XynapseInputBox from "../../components/mainInput/XynapseInputBox";
import { useOnboardingCard } from "../../components/OnboardingCard";
import StepContainer from "../../components/StepContainer";
import { TabBar } from "../../components/TabBar/TabBar";
import { IdeMessengerContext } from "../../context/IdeMessenger";
import { useWebviewListener } from "../../hooks/useWebviewListener";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import {
  selectDoneApplyStates,
  selectPendingToolCalls,
} from "../../redux/selectors/selectToolCalls";
import { selectCurrentOrg } from "../../redux/slices/profilesSlice";
import {
  appendRuntimeChatChunk,
  cancelToolCall,
  ChatHistoryItemWithMessageId,
  finishRuntimeChatTurn,
  newSession,
  startRuntimeChatTurn,
  updateToolCallOutput,
} from "../../redux/slices/sessionSlice";
import { streamEditThunk } from "../../redux/thunks/edit";
import {
  loadLastSession,
  saveCurrentSession,
} from "../../redux/thunks/session";
import { streamResponseThunk } from "../../redux/thunks/streamResponse";
import { isJetBrains, isMetaEquivalentKeyPressed } from "../../util";
import { ToolCallDiv } from "./ToolCallDiv";

import { useStore } from "react-redux";
import { BackgroundModeView } from "../../components/BackgroundMode/BackgroundModeView";
import FeedbackDialog from "../../components/dialogs/FeedbackDialog";

import { FatalErrorIndicator } from "../../components/config/FatalErrorNotice";
import InlineErrorMessage from "../../components/mainInput/InlineErrorMessage";
import { resolveEditorContent } from "../../components/mainInput/TipTapEditor/utils/resolveEditorContent";
import { resolvePlanningInput } from "../../components/mainInput/TipTapEditor/utils/planningInput";
import { setDialogMessage, setShowDialog } from "../../redux/slices/uiSlice";
import { RootState } from "../../redux/store";
import { cancelStream } from "../../redux/thunks/cancelStream";
import { getLocalStorage, setLocalStorage } from "../../util/localStorage";
import { getRuntimeAllowedToolsForMode } from "../../util/xynapseRuntimeTools";
import {
  buildPreviousDiscussion,
  createClientRunId,
  XynapseFindCoreRuntimeModel,
  XynapseEnvironmentCard,
  XynapseResearchCard,
} from "../../components/claw/ClawSidecarCard";
import { EmptyChatBody } from "./EmptyChatBody";
import { PlannerBridge } from "../../components/architecture/PlannerWelcome";
import { ExploreDialogWatcher } from "./ExploreDialogWatcher";
import { useAutoScroll } from "./useAutoScroll";

// Helper function to find the index of the latest conversation summary
function findLatestSummaryIndex(history: ChatHistoryItem[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].conversationSummary) {
      return i;
    }
  }
  return -1; // No summary found
}

const StepsDiv = styled.div`
  position: relative;
  background-color: transparent;

  & > * {
    position: relative;
  }

  .thread-message {
    margin: 0 0 0 1px;
  }
`;

export const MAIN_EDITOR_INPUT_ID = "main-editor-input";

function renderRuntimePromptFromEditorContent(
  content: any,
  contextItems: any[],
) {
  const prompt = renderChatMessage({
    role: "user",
    content,
  } as any).trim();
  const contextText = contextItems?.length
    ? renderContextItems(contextItems as any).trim()
    : "";

  return [prompt, contextText ? `Attached context:\n${contextText}` : ""]
    .filter(Boolean)
    .join("\n\n");
}

function fallbackRender({ error, resetErrorBoundary }: any) {
  // Call resetErrorBoundary() to reset the error boundary and retry the render.

  return (
    <div
      role="alert"
      className="px-2"
      style={{ backgroundColor: vscBackground }}
    >
      <p>Something went wrong:</p>
      <pre style={{ color: "red" }}>{error.message}</pre>
      <pre style={{ color: lightGray }}>{error.stack}</pre>

      <div className="text-center">
        <Button onClick={resetErrorBoundary}>Restart</Button>
      </div>
    </div>
  );
}

export function Chat() {
  const dispatch = useAppDispatch();
  const ideMessenger = useContext(IdeMessengerContext);
  const reduxStore = useStore<RootState>();
  const onboardingCard = useOnboardingCard();
  const showSessionTabs = useAppSelector(
    (store) => store.config.config.ui?.showSessionTabs,
  );
  const isStreaming = useAppSelector((state) => state.session.isStreaming);
  const [stepsOpen] = useState<(boolean | undefined)[]>([]);
  const [isCreatingAgent, setIsCreatingAgent] = useState(false);
  const xynapseSurface =
    ((window as any).xynapseSurface as
      | "core"
      | "lab"
      | "environment"
      | undefined) ?? "core";
  const mainTextInputRef = useRef<HTMLInputElement>(null);
  const stepsDivRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const history = useAppSelector((state) => state.session.history);
  const showChatScrollbar = useAppSelector(
    (state) => state.config.config.ui?.showChatScrollbar,
  );
  const isInEdit = useAppSelector((store) => store.session.isInEdit);

  const lastSessionId = useAppSelector((state) => state.session.lastSessionId);
  const allSessionMetadata = useAppSelector(
    (state) => state.session.allSessionMetadata,
  );
  const hasDismissedExploreDialog = useAppSelector(
    (state) => state.ui.hasDismissedExploreDialog,
  );
  const mode = useAppSelector((state) => state.session.mode);
  const runtimeRunIdsRef = useRef(new Set<string>());
  const jetbrains = useMemo(() => {
    return isJetBrains();
  }, []);

  const [hasWorkspace, setHasWorkspace] = useState(
    () => ((window as any).workspacePaths?.length ?? 0) > 0,
  );

  useWebviewListener(
    "updateWorkspacePaths",
    async (paths) => {
      (window as any).workspacePaths = paths;
      setHasWorkspace(paths.length > 0);
      if (paths.length > 0 && history.length === 0 && !lastSessionId) {
        dispatch(newSession());
      }
    },
    [dispatch, history.length, lastSessionId],
  );

  useWebviewListener(
    "xynapse/labRunEvent",
    async (event) => {
      if (!runtimeRunIdsRef.current.has(event.runId)) {
        return;
      }

      if (event.kind === "chunk" || event.kind === "error") {
        dispatch(
          appendRuntimeChatChunk({
            runId: event.runId,
            text: event.text ?? "",
          }),
        );
      }

      if (event.kind === "end" || event.kind === "error") {
        dispatch(
          finishRuntimeChatTurn({
            runId: event.runId,
            exitCode: event.exitCode,
          }),
        );
        runtimeRunIdsRef.current.delete(event.runId);
        void dispatch(
          saveCurrentSession({
            openNewSession: false,
            generateTitle: true,
          }),
        );
      }
    },
    [dispatch],
  );

  useAutoScroll(stepsDivRef, history);

  useEffect(() => {
    // Cmd + Backspace to delete current step
    const listener = (e: KeyboardEvent) => {
      if (
        e.key === "Backspace" &&
        (jetbrains ? e.altKey : isMetaEquivalentKeyPressed(e)) &&
        !e.shiftKey
      ) {
        void dispatch(cancelStream());
      }
    };
    window.addEventListener("keydown", listener);

    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, [isStreaming, jetbrains, isInEdit]);

  const { widget, highlights } = useFindWidget(
    stepsDivRef,
    tabsRef,
    isStreaming,
  );

  const sendInput = useCallback(
    (
      editorState: JSONContent,
      modifiers: InputModifiers,
      index?: number,
      editorToClearOnSend?: Editor,
    ) => {
      if (!hasWorkspace) {
        return;
      }

      const stateSnapshot = reduxStore.getState();
      const latestPendingToolCalls = selectPendingToolCalls(stateSnapshot);
      const latestPendingApplyStates = selectDoneApplyStates(stateSnapshot);
      const isCurrentlyInEdit = stateSnapshot.session.isInEdit;
      const codeToEditSnapshot = stateSnapshot.editModeState.codeToEdit;
      const selectedModelByRole =
        stateSnapshot.config.config.selectedModelByRole;
      const currentMode = stateSnapshot.session.mode;
      // Core runtime and background prompts discard the SDK command payload.
      // Keep BVC and Council in the built-in command stream in every non-editing mode.
      const planning = resolvePlanningInput(
        editorState,
        stateSnapshot.config.config.slashCommands,
        isCurrentlyInEdit,
      );
      if (planning) {
        if ("error" in planning || !selectedModelByRole.chat) {
          ideMessenger.post("showToast", [
            "warning",
            "error" in planning
              ? planning.error
              : "Select a Chat model in Settings before planning.",
          ]);
          return;
        }
        editorState = planning.input;
      }

      // Handle background mode specially
      if (currentMode === "background" && !isCurrentlyInEdit && !planning) {
        // Background mode triggers agent creation instead of chat
        const currentOrg = selectCurrentOrg(stateSnapshot);
        const organizationId =
          currentOrg?.id !== "personal" ? currentOrg?.id : undefined;

        setIsCreatingAgent(true);

        // Create agent and track loading state
        void (async () => {
          try {
            // Resolve context items from editor content (same as normal chat)
            const defaultContextProviders =
              stateSnapshot.config.config.experimental?.defaultContext ?? [];

            const { selectedContextItems, selectedCode, content } =
              await resolveEditorContent({
                editorState,
                modifiers,
                ideMessenger,
                defaultContextProviders,
                availableSlashCommands:
                  stateSnapshot.config.config.slashCommands,
                dispatch,
                getState: () => reduxStore.getState(),
              });

            await ideMessenger.request("createBackgroundAgent", {
              content,
              contextItems: selectedContextItems,
              selectedCode,
              organizationId,
            });

            // Clear input only after successful API call
            if (editorToClearOnSend) {
              editorToClearOnSend.commands.clearContent();
            }

            setIsCreatingAgent(false);
          } catch (error) {
            console.error("Failed to create background agent:", error);
            setIsCreatingAgent(false);
          }
        })();

        return;
      }

      // Cancel all pending tool calls
      latestPendingToolCalls.forEach((toolCallState) => {
        dispatch(
          cancelToolCall({
            toolCallId: toolCallState.toolCallId,
          }),
        );
      });

      // Reject all pending apply states
      latestPendingApplyStates.forEach((applyState) => {
        if (applyState.status !== "closed") {
          ideMessenger.post("rejectDiff", applyState);
        }
      });

      const shouldUseRuntime =
        !planning &&
        !isCurrentlyInEdit &&
        (currentMode === "agent" ||
          currentMode === "plan" ||
          currentMode === "full");

      // An unsupported chat provider keeps its own Continue adapter and tool policy.
      // Resolve before any workspace restore. Never swap in a different model.
      const runtimeModel = shouldUseRuntime
        ? XynapseFindCoreRuntimeModel(
            stateSnapshot.config.config,
            selectedModelByRole.chat,
          )
        : undefined;
      if (runtimeModel) {
        void (async () => {
          if (
            typeof index === "number" &&
            currentMode !== "plan" &&
            stateSnapshot.session.history.length > index + 1 &&
            (
              (stateSnapshot.session.history[index]?.message as any)
                ?.metadata as any
            )?.xynapseRuntimeRunId
          ) {
            const restoreResult = await ideMessenger.request(
              "xynapse/confirmAndRestoreRuntimeCheckpoint",
              {
                runId: (
                  (stateSnapshot.session.history[index]?.message as any)
                    ?.metadata as any
                )?.xynapseRuntimeRunId,
                sessionId: stateSnapshot.session.id,
              },
            );

            if (
              restoreResult.status === "error" ||
              restoreResult.content.action === "cancel"
            ) {
              return;
            }
          }

          const defaultContextProviders =
            stateSnapshot.config.config.experimental?.defaultContext ?? [];
          const { selectedContextItems, content } = await resolveEditorContent({
            editorState,
            modifiers,
            ideMessenger,
            defaultContextProviders,
            availableSlashCommands: stateSnapshot.config.config.slashCommands,
            dispatch,
            getState: () => reduxStore.getState(),
          });
          const { systemMessage: runtimeRules, appliedRules } =
            getSystemMessageWithRules({
              availableRules: stateSnapshot.config.config.rules,
              userMessage: {
                role: "user",
                content,
              } as any,
              contextItems: selectedContextItems,
              rulePolicies: stateSnapshot.ui.ruleSettings,
            });
          const prompt = renderRuntimePromptFromEditorContent(
            content,
            selectedContextItems,
          );

          if (!prompt.trim()) {
            return;
          }

          const allowedTools = getRuntimeAllowedToolsForMode({
            mode: currentMode,
            availableTools: stateSnapshot.config.config.tools,
            toolSettings: stateSnapshot.ui.toolSettings,
            toolGroupSettings: stateSnapshot.ui.toolGroupSettings,
          });

          const runId = createClientRunId();
          const branchHistory =
            typeof index === "number"
              ? stateSnapshot.session.history.slice(0, index)
              : stateSnapshot.session.history;
          runtimeRunIdsRef.current.add(runId);
          dispatch(
            startRuntimeChatTurn({
              runId,
              prompt,
              surface: "core",
              index,
              editorState,
              contextItems: selectedContextItems,
              appliedRules: [],
            }),
          );
          ideMessenger.post("xynapse/runtimePrompt", {
            runId,
            prompt,
            model: runtimeModel.model,
            modelTitle: runtimeModel.title,
            provider: runtimeModel.provider,
            surface: "core",
            sessionId: stateSnapshot.session.id,
            permissionMode:
              currentMode === "plan"
                ? "read-only"
                : currentMode === "full"
                  ? "danger-full-access"
                  : "workspace-write",
            planMode: currentMode === "plan",
            runtimeRules: runtimeRules.trim() || undefined,
            allowedTools,
            previousDiscussion: buildPreviousDiscussion(branchHistory),
          });
          editorToClearOnSend?.commands.clearContent();
        })();

        return;
      }

      const model = isCurrentlyInEdit
        ? (selectedModelByRole.edit ?? selectedModelByRole.chat)
        : selectedModelByRole.chat;

      if (!model) {
        return;
      }

      if (isCurrentlyInEdit && codeToEditSnapshot.length === 0) {
        return;
      }

      if (isCurrentlyInEdit) {
        void dispatch(
          streamEditThunk({
            editorState,
            codeToEdit: codeToEditSnapshot,
          }),
        );
      } else {
        void dispatch(streamResponseThunk({ editorState, modifiers, index }));

        if (editorToClearOnSend) {
          editorToClearOnSend.commands.clearContent();
        }
      }

      // Increment localstorage counter for popup
      const currentCount = getLocalStorage("mainTextEntryCounter");
      if (currentCount) {
        setLocalStorage("mainTextEntryCounter", currentCount + 1);
        if (currentCount === 300) {
          dispatch(setDialogMessage(<FeedbackDialog />));
          dispatch(setShowDialog(true));
        }
      } else {
        setLocalStorage("mainTextEntryCounter", 1);
      }
    },
    [dispatch, hasWorkspace, ideMessenger, reduxStore, setIsCreatingAgent],
  );

  useWebviewListener(
    "newSession",
    async () => {
      // unwrapResult(response) // errors if session creation failed
      mainTextInputRef.current?.focus?.();
    },
    [mainTextInputRef],
  );

  // Handle partial tool call output for streaming updates
  useWebviewListener(
    "toolCallPartialOutput",
    async (data) => {
      // Update tool call output in Redux store
      dispatch(
        updateToolCallOutput({
          toolCallId: data.toolCallId,
          contextItems: data.contextItems,
        }),
      );
    },
    [dispatch],
  );

  const isLastUserInput = useCallback(
    (index: number): boolean => {
      return !history
        .slice(index + 1)
        .some((entry) => entry.message.role === "user");
    },
    [history],
  );

  const renderChatHistoryItem = useCallback(
    (item: ChatHistoryItemWithMessageId, index: number) => {
      const {
        message,
        editorState,
        contextItems,
        appliedRules,
        toolCallStates,
      } = item;

      // Calculate once for the entire function
      const latestSummaryIndex = findLatestSummaryIndex(history);
      const isBeforeLatestSummary =
        latestSummaryIndex !== -1 && index < latestSummaryIndex;

      if (message.role === "user") {
        return (
          <XynapseInputBox
            onEnter={(editorState, modifiers) =>
              sendInput(editorState, modifiers, index)
            }
            isLastUserInput={isLastUserInput(index)}
            isMainInput={false}
            editorState={editorState ?? item.message.content}
            contextItems={contextItems}
            appliedRules={appliedRules}
            inputId={message.id}
            disabled={!hasWorkspace}
          />
        );
      }

      if (message.role === "tool") {
        return null;
      }

      if (message.role === "assistant") {
        return (
          <>
            {/* Always render assistant content through normal path */}
            <div className="thread-message">
              <TimelineItem
                item={item}
                iconElement={
                  <ChatBubbleOvalLeftIcon width="16px" height="16px" />
                }
                open={
                  typeof stepsOpen[index] === "undefined"
                    ? true
                    : stepsOpen[index]!
                }
                onToggle={() => {}}
              >
                <StepContainer
                  index={index}
                  isLast={index === history.length - 1}
                  item={item}
                  latestSummaryIndex={latestSummaryIndex}
                />
              </TimelineItem>
            </div>

            {toolCallStates && (
              <ToolCallDiv
                toolCallStates={toolCallStates}
                historyIndex={index}
              />
            )}
          </>
        );
      }

      if (message.role === "thinking") {
        return (
          <div className={isBeforeLatestSummary ? "opacity-50" : ""}>
            <ThinkingBlockPeek
              content={renderChatMessage(message)}
              redactedThinking={message.redactedThinking}
              index={index}
              prevItem={index > 0 ? history[index - 1] : null}
              inProgress={index === history.length - 1 && isStreaming}
              signature={message.signature}
            />
          </div>
        );
      }

      // Default case - regular assistant message
      return (
        <div className="thread-message">
          <TimelineItem
            item={item}
            iconElement={<ChatBubbleOvalLeftIcon width="16px" height="16px" />}
            open={
              typeof stepsOpen[index] === "undefined" ? true : stepsOpen[index]!
            }
            onToggle={() => {}}
          >
            <StepContainer
              index={index}
              isLast={index === history.length - 1}
              item={item}
              latestSummaryIndex={latestSummaryIndex}
            />
          </TimelineItem>
        </div>
      );
    },
    [sendInput, isLastUserInput, history, stepsOpen, isStreaming, hasWorkspace],
  );

  const showScrollbar = showChatScrollbar ?? window.innerHeight > 5000;
  const shouldShowMainInput = hasWorkspace && xynapseSurface === "core";
  const emptyStateBody =
    history.length > 0 ? null : mode === "background" ? (
      <BackgroundModeView isCreatingAgent={isCreatingAgent} />
    ) : !hasWorkspace ? (
      <EmptyChatBody noWorkspace />
    ) : (
      history.length === 0 && (
        <EmptyChatBody showOnboardingCard={onboardingCard.show} />
      )
    );

  if (xynapseSurface === "lab") {
    return (
      <>
        <StepsDiv
          ref={stepsDivRef}
          className={`min-h-0 flex-1 overflow-y-scroll pt-[8px] ${showScrollbar ? "thin-scrollbar" : "no-scrollbar"}`}
        >
          {highlights}
          <div className="mx-2 mb-3">
            <XynapseResearchCard showOpenFolderAction={!hasWorkspace} />
          </div>
        </StepsDiv>
      </>
    );
  }

  if (xynapseSurface === "environment") {
    return (
      <>
        <StepsDiv
          ref={stepsDivRef}
          className={`min-h-0 flex-1 overflow-y-scroll pt-[8px] ${showScrollbar ? "thin-scrollbar" : "no-scrollbar"}`}
        >
          <div className="mx-2 mb-3">
            <XynapseEnvironmentCard showOpenFolderAction={!hasWorkspace} />
          </div>
        </StepsDiv>
      </>
    );
  }

  return (
    <PlannerBridge>
      {!!showSessionTabs && !isInEdit && <TabBar ref={tabsRef} />}
      {widget}

      <StepsDiv
        ref={stepsDivRef}
        className={`min-h-0 flex-1 overflow-y-scroll pt-[8px] ${showScrollbar ? "thin-scrollbar" : "no-scrollbar"}`}
      >
        {highlights}
        {history
          .filter((item) => item.message.role !== "system")
          .map((item, index: number) => (
            <div
              key={item.message.id}
              style={{
                minHeight: index === history.length - 1 ? "200px" : 0,
              }}
            >
              <ErrorBoundary
                FallbackComponent={fallbackRender}
                onReset={() => {
                  dispatch(newSession());
                }}
              >
                {renderChatHistoryItem(item, index)}
              </ErrorBoundary>
              {index === history.length - 1 && <InlineErrorMessage />}
            </div>
          ))}
        {emptyStateBody}
      </StepsDiv>
      <div className={"relative"}>
        <div
          style={{
            pointerEvents: isStreaming ? "none" : "auto",
          }}
        >
          <div className="flex flex-row items-center justify-between pb-1 pl-0.5 pr-2">
            <div className="xs:flex hidden items-center gap-1">
              {history.length === 0 && lastSessionId && !isInEdit && (
                <NewSessionButton
                  onClick={async () => {
                    await dispatch(loadLastSession());
                  }}
                  className="flex items-center gap-2"
                >
                  <ArrowLeftIcon className="h-3 w-3" />
                  <span className="text-xs">Last Session</span>
                </NewSessionButton>
              )}
            </div>
          </div>
          <FatalErrorIndicator />
          {!hasDismissedExploreDialog && <ExploreDialogWatcher />}
        </div>

        {shouldShowMainInput ? (
          <XynapseInputBox
            isMainInput
            isLastUserInput={false}
            onEnter={(editorState, modifiers, editor) =>
              sendInput(editorState, modifiers, undefined, editor)
            }
            inputId={MAIN_EDITOR_INPUT_ID}
          />
        ) : null}
      </div>
    </PlannerBridge>
  );
}
