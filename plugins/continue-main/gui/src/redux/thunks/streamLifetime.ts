import type { RootState } from "../store";

/** Stop and session changes replace the controller. A new request may already
 * be streaming by the time an older context lookup or RPC finishes. */
export function streamLifetime(getState: () => RootState) {
  const { id, streamAborter } = getState().session;
  const { signal } = streamAborter;

  function current() {
    const session = getState().session;
    return (
      !signal.aborted &&
      session.streamAborter === streamAborter &&
      session.id === id
    );
  }

  // Context providers, tool calls and compilation can outlive cancellation.
  // Stop waiting promptly. The owning thunk checks current() before publishing
  // any late results. Promise.race also observes late rejections.
  async function waitFor(run: () => Promise<void>) {
    if (!current()) return;
    let cancel!: () => void;
    const aborted = new Promise<void>((resolve) => {
      cancel = resolve;
    });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.race([run(), aborted]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  return { current, waitFor };
}
