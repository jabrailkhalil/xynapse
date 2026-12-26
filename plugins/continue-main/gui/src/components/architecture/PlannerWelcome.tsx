import {
  ArrowRightIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  MapIcon,
  PlayIcon,
} from "@heroicons/react/24/outline";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { StudyButton, demoResult } from "./StudyReplay";
import "./planner.css";

type OpenPlan = { open: () => void; hasDraft: boolean };
const LaunchContext = createContext<{
  entry: OpenPlan | null;
  register: Dispatch<SetStateAction<OpenPlan | null>>;
} | null>(null);

// The main TipTap toolbar owns one plan per chat. The welcome surface only
// launches that instance, so switching tabs never creates a second draft.
export function PlannerBridge({ children }: { children: ReactNode }) {
  const [entry, register] = useState<OpenPlan | null>(null);
  const bridge = useMemo(() => ({ entry, register }), [entry]);
  return (
    <LaunchContext.Provider value={bridge}>{children}</LaunchContext.Provider>
  );
}
export function usePlannerEntry(
  open: () => void,
  hasDraft: boolean,
  enabled: boolean,
) {
  const register = useContext(LaunchContext)?.register;
  useEffect(() => {
    if (!enabled || !register) return;
    register({ open, hasDraft });
    return () => register(null);
  }, [register, enabled, hasDraft, open]);
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M7 11h7l8.4 14.8L34 11h7L26 30.7 36 49h-7.5L20.9 35.6 10.1 49H3l14.4-18.7Z" />
      <path d="M34 25h7l5.2 14L56 25h7L38.5 61H31l10.8-16Z" />
    </svg>
  );
}

function Signal() {
  return (
    <div className="xy-signal" aria-hidden="true">
      <svg
        viewBox="0 0 348 120"
        fill="none"
        preserveAspectRatio="xMidYMid meet"
      >
        <g className="xy-lines" strokeWidth="1.25">
          <path d="M-1 16h52c43 0 34 44 79 44h44M-1 104h51c43 0 35-44 80-44M18 60h125" />
          <path d="M174 60h42c50 0 39-44 87-44h46M218 60c48 0 38 44 84 44h47M209 60h124" />
        </g>
        <path
          className="xy-trace"
          d="M21 104h29c43 0 35-44 80-44H216c50 0 39-44 87-44h33"
          strokeWidth="1.5"
        />
        <path
          className="xy-arc"
          d="M50 104c43 0 35-44 80-44H216c50 0 39-44 87-44"
          strokeWidth="2"
          strokeDasharray="4 32"
          strokeLinecap="round"
        />
        <g className="xy-dot" strokeWidth="1.4">
          <circle cx="45" cy="16" r="4" />
          <circle cx="75" cy="60" r="4" />
          <circle cx="285" cy="60" r="4" />
          <circle cx="308" cy="104" r="4" />
        </g>
        <circle cx="48" cy="104" r="5" className="xy-live" />
        <circle cx="277" cy="22" r="4" className="xy-live" />
        <circle
          cx="174"
          cy="60"
          r="56"
          className="xy-orbit"
          strokeDasharray="2 6"
        />
        <circle cx="174" cy="60" r="45" className="xy-orbit" />
      </svg>
      <div>
        <Wordmark />
      </div>
    </div>
  );
}

export function PlannerWelcome({ openFolder }: { openFolder?: () => void }) {
  const entry = useContext(LaunchContext)?.entry;
  return (
    <div className="xy-start bvc-theme">
      <div className="xy-home">
        <Signal />
        <h1>Xynapse</h1>
        <p>
          {openFolder
            ? "Откройте проект, чтобы работать с кодом и собирать планы в чате."
            : entry
            ? "Задайте вопрос или начните с плана."
            : "Задайте вопрос или посмотрите пример."}
        </p>
        <div className="xy-quick">
          {openFolder ? (
            <button type="button" className="xy-route" onClick={openFolder}>
              <span>
                <FolderOpenIcon />
              </span>
              <span>
                <b>Открыть папку</b>
                <small>Выбрать проект на компьютере</small>
              </span>
              <ArrowRightIcon />
            </button>
          ) : (
            <PlanShortcut />
          )}
          <ReplayShortcut />
        </div>
        {!openFolder && (
          <div className="xy-keys">
            <kbd>@</kbd> Контекст <i />
            <kbd>/</kbd> Команды
          </div>
        )}
      </div>
    </div>
  );
}

function PlanShortcut() {
  const entry = useContext(LaunchContext)?.entry;
  if (!entry) return null;
  return (
    <button type="button" className="xy-route" onClick={entry.open}>
      <span>
        <MapIcon />
      </span>
      <span>
        <b>{entry.hasDraft ? "Вернуться к плану" : "Спланировать задачу"}</b>
        <small>Этапы, связи и выбор решения</small>
      </span>
      <ArrowRightIcon />
    </button>
  );
}

function ReplayShortcut() {
  return (
    <StudyButton className="xy-route xy-demo">
      <span>
        <PlayIcon />
      </span>
      <span>
        <b>Как работает BVC</b>
        <small>
          Без ключа · {demoResult.used} сравнений из {demoResult.votes.length}
        </small>
      </span>
      <ChevronRightIcon />
    </StudyButton>
  );
}
export function OnboardingPreview() {
  return (
    <div className="xy-start xy-compact bvc-theme">
      <div className="xy-home">
        <Signal />
        <h1>Xynapse</h1>
        <p>Начните без ключа или подключите модель ниже.</p>
        <div className="xy-quick">
          <PlanShortcut />
          <ReplayShortcut />
        </div>
      </div>
    </div>
  );
}
