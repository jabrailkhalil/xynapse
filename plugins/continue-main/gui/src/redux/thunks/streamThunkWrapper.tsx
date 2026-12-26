import { createAsyncThunk } from "@reduxjs/toolkit";
import posthog from "posthog-js";
import StreamErrorDialog from "../../pages/gui/StreamError";
import { analyzeError } from "../../util/errorAnalysis";
import { selectSelectedChatModel } from "../slices/configSlice";
import { setDialogMessage, setShowDialog } from "../slices/uiSlice";
import { ThunkApiType } from "../store";
import { cancelStream, hasPartialAnswer } from "./cancelStream";
import { saveCurrentSession } from "./session";
import { streamLifetime } from "./streamLifetime";
import type { ChatSubmission } from "./streamResponse";

export const streamThunkWrapper = createAsyncThunk<
  void,
  (registerRetry: (draft: ChatSubmission) => void) => Promise<void>,
  ThunkApiType
>("chat/streamWrapper", async (runStream, { dispatch, extra, getState }) => {
  const stream = streamLifetime(getState);
  const initialConfig = getState().config.config;
  let retry: ChatSubmission | undefined;
  try {
    await stream.waitFor(() =>
      runStream((draft) => {
        retry = draft;
      }),
    );
    if (!stream.current()) return;
    const state = getState();
    if (!state.session.isInEdit) {
      await dispatch(
        saveCurrentSession({
          openNewSession: false,
          generateTitle: true,
        }),
      );
    }
  } catch (e) {
    if (!stream.current()) return;
    const savingPartial = hasPartialAnswer(getState());
    // Capture before cancellation removes the failed turn from the history.
    // A follow-up to a tool cannot safely be retried as a fresh user prompt.
    const lastInput = getState().session.history.findLast(
      (item) => item.message.role === "user" || item.message.role === "tool",
    );
    if (lastInput?.message.role !== "user") retry = undefined;
    const cancelling = dispatch(cancelStream());
    // cancelStream replaces the controller synchronously. A later Stop,
    // session switch or user submission also supersedes this error dialog.
    const afterCancel = streamLifetime(getState);
    await cancelling;
    const state = getState();
    if (!afterCancel.current() || state.session.isStreaming) return;
    if (
      !savingPartial &&
      !state.session.isInEdit &&
      state.session.history.length > 0
    ) {
      await dispatch(
        saveCurrentSession({
          openNewSession: false,
          generateTitle: false,
        }),
      );
    }
    if (!afterCancel.current() || getState().session.isStreaming) return;
    const history = state.session.history;
    const getRetry = retry
      ? () => {
          const current = getState();
          if (
            !afterCancel.current() ||
            current.session.isStreaming ||
            current.session.isInEdit ||
            current.session.history !== history ||
            current.config.config !== initialConfig
          )
            return;
          return retry;
        }
      : undefined;
    dispatch(
      setDialogMessage(<StreamErrorDialog error={e} getRetry={getRetry} />),
    );
    dispatch(setShowDialog(true));

    // Get the selected model from the state for error analysis
    const selectedModel = selectSelectedChatModel(state);

    const { parsedError, statusCode, modelTitle, providerName } = analyzeError(
      e,
      selectedModel,
    );

    const errorData = {
      error_type: statusCode ? `HTTP ${statusCode}` : "Unknown",
      error_message: parsedError,
      model_provider: providerName,
      model_title: modelTitle,
    };

    posthog.capture("gui_stream_error", errorData);
  }
});
