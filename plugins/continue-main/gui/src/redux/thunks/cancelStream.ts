import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  abortStream,
  clearDanglingMessages,
  setInactive,
} from "../slices/sessionSlice";
import type { RootState, ThunkApiType } from "../store";
import { saveCurrentSession } from "./session";

export function hasPartialAnswer({ session }: RootState) {
  const last = session.history.at(-1)?.message;
  return (
    session.isStreaming &&
    !session.isInEdit &&
    last?.role === "assistant" &&
    !!last.content
  );
}

export const cancelStream = createAsyncThunk<void, undefined, ThunkApiType>(
  "chat/cancelStream",
  async (_, { dispatch, getState }) => {
    const savePartial = hasPartialAnswer(getState());
    dispatch(setInactive());
    dispatch(abortStream());

    // Clear any dangling incomplete tool calls, thinking messages, etc.
    dispatch(clearDanglingMessages());

    // Snapshot the interrupted answer now. The old stream cannot safely save
    // the current session when its provider eventually returns. Do not start
    // a separate title-generation request on Stop.
    if (savePartial) {
      await dispatch(
        saveCurrentSession({ openNewSession: false, generateTitle: false }),
      );
    }
  },
);
