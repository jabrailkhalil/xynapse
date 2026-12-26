import { createAsyncThunk, unwrapResult } from "@reduxjs/toolkit";
import { JSONContent } from "@tiptap/core";
import posthog from "posthog-js";
import { v4 as uuidv4 } from "uuid";
import { resolveEditorContent } from "../../components/mainInput/TipTapEditor/utils/resolveEditorContent";
import {
  commandForStream,
  isPlanner,
  planningPreviewOnly,
  type PlannerInputModifiers,
} from "../../components/mainInput/TipTapEditor/utils/planningInput";
import { selectSelectedChatModel } from "../slices/configSlice";
import {
  resetNextCodeBlockToApplyIndex,
  submitEditorAndInitAtIndex,
  updateHistoryItemAtIndex,
} from "../slices/sessionSlice";
import { ThunkApiType } from "../store";
import { streamNormalInput } from "./streamNormalInput";
import { streamLifetime } from "./streamLifetime";
import { streamThunkWrapper } from "./streamThunkWrapper";
import { updateFileSymbolsFromFiles } from "./updateFileSymbols";

export interface ChatSubmission {
  editorState: JSONContent;
  modifiers: PlannerInputModifiers;
  index?: number;
}

export const streamResponseThunk = createAsyncThunk<
  void,
  ChatSubmission,
  ThunkApiType
>(
  "chat/streamResponse",
  async ({ editorState, modifiers, index }, { dispatch, extra, getState }) => {
    await dispatch(
      streamThunkWrapper(async (registerRetry) => {
        const state = getState();
        const { current } = streamLifetime(getState);
        const selectedChatModel = selectSelectedChatModel(state);
        const inputIndex = index ?? state.session.history.length; // Either given index or concat to end

        if (!selectedChatModel) {
          throw new Error("No chat model selected");
        }
        dispatch(
          submitEditorAndInitAtIndex({ index: inputIndex, editorState }),
        );
        registerRetry({
          index: inputIndex,
          editorState,
          modifiers: {
            noContext: true,
            useCodebase: false,
            planningPreviewOnly:
              modifiers.planningPreviewOnly ||
              planningPreviewOnly(state.session.mode),
          },
        });

        dispatch(resetNextCodeBlockToApplyIndex());

        const defaultContextProviders =
          state.config.config.experimental?.defaultContext ?? [];

        // Resolve context providers and construct new history
        const {
          selectedContextItems,
          selectedCode,
          content,
          legacyCommandWithInput,
        } = await resolveEditorContent({
          editorState,
          modifiers,
          ideMessenger: extra.ideMessenger,
          defaultContextProviders,
          availableSlashCommands: state.config.config.slashCommands,
          // A delayed provider must not clear a newer turn's loading flag.
          dispatch: (action) => (current() ? dispatch(action) : action),
          getState,
        });
        if (!current()) return;
        if (
          legacyCommandWithInput &&
          isPlanner(legacyCommandWithInput.command) &&
          state.config.config !== getState().config.config
        ) {
          throw new Error(
            "The model configuration changed. Review the planning roles and send the task again.",
          );
        }

        // symbols for both context items AND selected codeblocks
        const filesForSymbols = [
          ...selectedContextItems
            .filter((item) => item.uri?.type === "file" && item?.uri?.value)
            .map((item) => item.uri!.value),
          ...selectedCode.map((rif) => rif.filepath),
        ];
        void dispatch(updateFileSymbolsFromFiles(filesForSymbols));

        dispatch(
          updateHistoryItemAtIndex({
            index: inputIndex,
            updates: {
              message: {
                role: "user",
                content,
                id: uuidv4(),
              },
              contextItems: selectedContextItems,
            },
          }),
        );

        posthog.capture("step run", {
          step_name: "User Input",
          params: {},
        });
        posthog.capture("userInput", {});

        if (legacyCommandWithInput) {
          posthog.capture("step run", {
            step_name: legacyCommandWithInput.command.name,
            params: {},
          });
        }

        unwrapResult(
          await dispatch(
            streamNormalInput({
              legacySlashCommandData: legacyCommandWithInput
                ? {
                    command: commandForStream(
                      legacyCommandWithInput.command,
                      modifiers.planningPreviewOnly === true ||
                        planningPreviewOnly(state.session.mode) ||
                        planningPreviewOnly(getState().session.mode),
                    ),
                    contextItems: selectedContextItems,
                    historyIndex: inputIndex,
                    input: legacyCommandWithInput.input,
                    selectedCode,
                  }
                : undefined,
            }),
          ),
        );
      }),
    );
  },
);
