import {
  ArrowPathIcon,
  CheckIcon,
  ClipboardDocumentIcon,
  DocumentTextIcon,
} from "@heroicons/react/24/outline";
import type { FromWebviewProtocol } from "core/protocol";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IdeMessengerContext } from "../../context/IdeMessenger";

const loadFailure =
  "Could not load Lab history. Check the project folder and refresh.";
const openFailure =
  "Could not open this file. Refresh Lab history and try again.";

// Filesystem failures can contain local paths and raw transport messages.
function historyFailure(detail: string | undefined, fallback: string) {
  switch (detail) {
    case "Open a project folder first. Lab history is stored per workspace.":
    case "No workspace folder is open.":
    case "Lab artifact was not found.":
      return detail;
    default:
      return fallback;
  }
}

type LabHistoryItem =
  FromWebviewProtocol["xynapse/listLabHistory"][1]["items"][number];

function getLabHistoryKindLabel(kind: string) {
  switch (kind) {
    case "bvc":
      return "BVC";
    case "council":
      return "Council";
    case "audit":
      return "Audit";
    case "compare":
      return "Compare";
    default:
      return "Research";
  }
}

function getLabHistoryStatusLabel(item: LabHistoryItem) {
  if (item.incomplete) {
    return "incomplete";
  }
  if (item.exitCode === 0) {
    return "done";
  }
  if (item.exitCode === null || item.exitCode === undefined) {
    return "status unknown";
  }
  return "error";
}

function formatLabHistoryDate(value?: string) {
  if (!value) {
    return "Unknown date";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function LabHistoryPanel({
  items,
  loading,
  error,
  search,
  onSearchChange,
  onRefresh,
  onOpenArtifact,
  onCopyCorePrompt,
  copiedPromptId,
}: {
  items: LabHistoryItem[];
  loading: boolean;
  error: string | null;
  search: string;
  onSearchChange: (value: string) => void;
  onRefresh: () => void;
  onOpenArtifact: (relPath: string) => void;
  onCopyCorePrompt: (item: LabHistoryItem) => void;
  copiedPromptId: string | null;
}) {
  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return items;
    }
    return items.filter((item) =>
      [
        item.title,
        item.task,
        item.kind,
        item.model,
        item.summary,
        item.reportRelPath,
      ]
        .filter(Boolean)
        .join("\n")
        .toLowerCase()
        .includes(query),
    );
  }, [items, search]);

  return (
    <div className="border-input-border bg-input mt-2 box-border min-w-0 rounded-xl border border-solid p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-description text-xs" role="status">
          {loading
            ? "Loading…"
            : error && !items.length
            ? "Unavailable"
            : `${filteredItems.length} of ${items.length} reports`}
        </span>
        <button
          type="button"
          className="text-description hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-lg border border-solid border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium transition hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
          disabled={loading}
          onClick={onRefresh}
          title="Refresh saved Lab research reports."
        >
          <ArrowPathIcon
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      <input
        className="text-input-foreground border-input-border bg-input placeholder:text-description focus:border-border-focus mt-3 box-border w-full min-w-0 rounded-lg border border-solid px-3 py-2 text-xs focus:outline-none"
        aria-label="Filter Lab history"
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder="Search research, task, model, report..."
        title="Filter Lab research history."
      />

      {error ? (
        <div
          role="alert"
          className="text-error mt-3 break-words rounded-lg border border-solid border-red-300/20 bg-red-300/10 p-2 text-xs leading-5"
        >
          {error}
        </div>
      ) : null}

      <div className="mt-3 max-h-80 space-y-2 overflow-auto pr-1">
        {loading && items.length === 0 ? (
          <div className="text-description rounded-lg border border-solid border-white/10 bg-black/25 p-3 text-xs">
            Loading Lab history...
          </div>
        ) : null}

        {!loading && !error && filteredItems.length === 0 ? (
          <div className="text-description border-input-border rounded-lg border border-solid p-3 text-xs leading-5">
            {items.length > 0
              ? "No reports match this search."
              : "No saved Lab reports yet. BVC and Council previews open temporarily and are not added to history."}
          </div>
        ) : null}

        {filteredItems.map((item) => {
          const status = getLabHistoryStatusLabel(item);
          const copied = copiedPromptId === item.id;

          return (
            <article
              key={item.id}
              className="border-input-border bg-background min-w-0 rounded-lg border border-solid p-3"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-foreground rounded-full border border-solid border-violet-300/20 bg-violet-300/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em]">
                  {getLabHistoryKindLabel(item.kind)}
                </span>
                <span
                  className={`rounded-full border border-solid px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                    status === "error"
                      ? "border-red-300/20 bg-red-300/10 text-error"
                      : status === "done"
                      ? "border-emerald-300/20 bg-emerald-300/10 text-foreground"
                      : "border-input-border text-description"
                  }`}
                >
                  {status}
                </span>
                <span className="text-description min-w-0 truncate text-[10px]">
                  {formatLabHistoryDate(item.createdAt ?? item.updatedAt)}
                </span>
              </div>

              <div className="text-foreground mt-2 min-w-0 break-words text-sm font-semibold">
                {item.task || item.title}
              </div>
              {item.model ? (
                <div className="text-description mt-1 truncate text-[10px]">
                  {item.model}
                </div>
              ) : null}
              {item.summary ? (
                <p className="text-description m-0 mt-2 line-clamp-3 text-xs leading-5">
                  {item.summary}
                </p>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="text-description hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-lg border border-solid border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium transition hover:bg-white/10"
                  onClick={() => onOpenArtifact(item.reportRelPath)}
                  title={item.reportRelPath}
                >
                  <DocumentTextIcon className="h-3.5 w-3.5" />
                  Report
                </button>
                {!item.incomplete && item.planRelPath ? (
                  <button
                    type="button"
                    className="text-description hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-lg border border-solid border-white/10 bg-white/5 px-2 py-1 text-[10px] font-medium transition hover:bg-white/10"
                    onClick={() => onOpenArtifact(item.planRelPath!)}
                    title={item.planRelPath}
                  >
                    <DocumentTextIcon className="h-3.5 w-3.5" />
                    Core plan
                  </button>
                ) : null}
                {!item.incomplete && item.corePrompt ? (
                  <button
                    type="button"
                    className="text-foreground bg-input border-input-border hover:bg-list-active inline-flex cursor-pointer items-center gap-1 rounded-lg border border-solid px-2 py-1 text-[10px] font-medium transition"
                    onClick={() => onCopyCorePrompt(item)}
                    title="Copy the prepared prompt for Xynapse Core."
                  >
                    {copied ? (
                      <CheckIcon className="h-3.5 w-3.5" />
                    ) : (
                      <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                    )}
                    {copied ? "Copied" : "Copy Core prompt"}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function XynapseLabHistoryView() {
  const navigate = useNavigate();
  const ideMessenger = useContext(IdeMessengerContext);
  const [historyItems, setHistoryItems] = useState<LabHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);

  const workspaceDir = useMemo(() => {
    const workspacePaths = window.workspacePaths;
    return Array.isArray(workspacePaths) ? workspacePaths[0] : undefined;
  }, []);

  const refreshLabHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const response = await ideMessenger.request("xynapse/listLabHistory", {
        workspaceDir,
      });
      if (response.status === "success") {
        setHistoryItems(response.content?.items ?? []);
        setHistoryError(
          response.content?.error
            ? historyFailure(response.content.error, loadFailure)
            : null,
        );
      } else {
        setHistoryError(historyFailure(response.error, loadFailure));
      }
    } catch {
      setHistoryError(loadFailure);
    } finally {
      setHistoryLoading(false);
    }
  }, [ideMessenger, workspaceDir]);

  const openLabArtifact = useCallback(
    async (relPath: string) => {
      setHistoryError(null);
      try {
        const response = await ideMessenger.request("xynapse/openLabArtifact", {
          workspaceDir,
          relPath,
        });
        if (response.status === "success" && response.content?.ok) return;
        const detail =
          response.status === "error"
            ? response.error
            : response.content?.error;
        setHistoryError(historyFailure(detail, openFailure));
      } catch {
        setHistoryError(openFailure);
      }
    },
    [ideMessenger, workspaceDir],
  );

  const copyCorePrompt = useCallback(
    (item: LabHistoryItem) => {
      if (item.incomplete || !item.corePrompt) {
        return;
      }
      ideMessenger.post("copyText", { text: item.corePrompt });
      setCopiedPromptId(item.id);
      setTimeout(() => setCopiedPromptId(null), 1400);
    },
    [ideMessenger],
  );

  useEffect(() => {
    void refreshLabHistory();
  }, [refreshLabHistory]);

  return (
    <div className="flex flex-1 flex-col overflow-auto overflow-x-hidden px-2 pb-3">
      <div className="my-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-description text-[10px] font-semibold uppercase tracking-[0.18em]">
            Xynapse Lab
          </div>
          <h2 className="text-foreground m-0 mt-1 text-base font-semibold">
            Research history
          </h2>
          <p className="text-description m-0 mt-1 text-xs leading-5">
            Saved research reports and Core-ready plans for the current
            workspace.
          </p>
        </div>
        <button
          type="button"
          className="text-description hover:text-foreground inline-flex cursor-pointer items-center rounded-lg border border-solid border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium transition hover:bg-white/10"
          onClick={() => navigate("/")}
          title="Return to Xynapse Lab."
        >
          Back
        </button>
      </div>
      <LabHistoryPanel
        items={historyItems}
        loading={historyLoading}
        error={historyError}
        search={historySearch}
        onSearchChange={setHistorySearch}
        onRefresh={refreshLabHistory}
        onOpenArtifact={openLabArtifact}
        onCopyCorePrompt={copyCorePrompt}
        copiedPromptId={copiedPromptId}
      />
    </div>
  );
}
