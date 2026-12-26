import {
  ArrowPathIcon,
  ChevronDownIcon,
  Cog6ToothIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/Auth";
import { AddModelForm } from "../../forms/AddModelForm";
import { useAppDispatch, useAppSelector } from "../../redux/hooks";
import { setDialogMessage, setShowDialog } from "../../redux/slices/uiSlice";
import { updateSelectedModelByRole } from "../../redux/thunks/updateSelectedModelByRole";
import { getMetaKeyLabel, isMetaEquivalentKeyPressed } from "../../util";
import { CONFIG_ROUTES } from "../../util/navigation";
import {
  Divider,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "../ui";
import { ModelIcon } from "./ModelIcon";
import { ModelOptionLabel } from "./ModelOptionLabel";
import { selectionFor, type ModelOption } from "./modelOptions";

type Selection = ModelOption | "add" | "settings";

export default function ModelSelect() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const editing = useAppSelector((state) => state.session.isInEdit);
  const config = useAppSelector((state) => state.config.config);
  const loading = useAppSelector((state) => state.config.loading);
  const { selectedProfile } = useAuth();
  const { activeRole, options, available, current } = useMemo(
    () => selectionFor(config, editing),
    [config, editing],
  );

  const select = useCallback(
    (option: ModelOption) => {
      if (!selectedProfile || option.problem || current?.value === option.value)
        return;
      void dispatch(
        updateSelectedModelByRole({
          selectedProfile,
          role: activeRole,
          modelTitle: option.value,
        }),
      );
    },
    [activeRole, current, dispatch, selectedProfile],
  );

  useEffect(() => {
    const cycle = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.shiftKey ||
        event.altKey ||
        event.key !== "'" ||
        !isMetaEquivalentKeyPressed(event) ||
        !selectedProfile ||
        !available.length ||
        loading
      )
        return;
      event.preventDefault();
      const index = current ? available.indexOf(current) : -1;
      select(available[(index + 1) % available.length]);
    };
    window.addEventListener("keydown", cycle);
    return () => window.removeEventListener("keydown", cycle);
  }, [available, current, loading, select, selectedProfile]);

  function handleChange(choice: Selection | null) {
    if (choice === "settings") {
      navigate(CONFIG_ROUTES.MODELS);
    } else if (choice === "add") {
      dispatch(setShowDialog(true));
      dispatch(
        setDialogMessage(
          <AddModelForm onDone={() => dispatch(setShowDialog(false))} />,
        ),
      );
    } else if (choice) {
      select(choice);
    }
  }

  return (
    <Listbox value={current ?? null} onChange={handleChange}>
      <div className="relative flex min-w-0">
        <ListboxButton
          data-testid="model-select-button"
          className="text-description h-[18px] min-w-0 gap-1 border-none"
        >
          <ModelIcon
            model={current?.model}
            provider={current?.provider}
            className="h-3.5 w-3.5 shrink-0"
          />
          <span
            className="min-w-0 truncate hover:brightness-110"
            title={current?.title}
          >
            {current?.title ??
              (activeRole === "edit"
                ? "Select Edit model"
                : "Select Chat model")}
          </span>
          <ChevronDownIcon
            className="hidden h-2 w-2 shrink-0 min-[200px]:flex"
            aria-hidden="true"
          />
        </ListboxButton>
        <ListboxOptions className="box-border max-h-[60vh] min-w-[min(95vw,12rem)] max-w-[min(95vw,360px)] py-1">
          <ListboxOption
            value="settings"
            className="data-[focus]:bg-list-active data-[focus]:text-list-active-foreground py-2"
          >
            <span className="flex items-center gap-2 text-sm">
              <Cog6ToothIcon className="h-4 w-4" aria-hidden="true" />
              Manage models
            </span>
          </ListboxOption>
          <Divider className="!my-0" />
          {loading ? (
            <div className="text-description flex items-center gap-2 p-2 text-xs">
              <ArrowPathIcon
                className="h-4 w-4 animate-spin"
                aria-hidden="true"
              />
              Loading models…
            </div>
          ) : options.length ? (
            options.map((option, index) => (
              <ListboxOption
                key={`${option.value}-${index}`}
                value={option}
                disabled={!!option.problem}
                className="data-[focus]:bg-list-active data-[focus]:text-list-active-foreground"
              >
                <ModelOptionLabel
                  option={option}
                  selected={option === current}
                />
              </ListboxOption>
            ))
          ) : (
            <div className="text-description-muted px-2 py-4 text-center text-sm">
              No Chat models configured
            </div>
          )}
          {!loading && selectedProfile?.profileType === "local" && (
            <>
              <Divider className="!my-0" />
              <ListboxOption
                value="add"
                className="data-[focus]:bg-list-active data-[focus]:text-list-active-foreground py-2"
              >
                <span className="flex items-center gap-2 text-sm">
                  <PlusIcon className="h-4 w-4" aria-hidden="true" />
                  Add Chat model
                </span>
              </ListboxOption>
            </>
          )}
          {!loading && available.length > 1 && (
            <div className="text-description-muted p-2 text-xs">
              <kbd>{getMetaKeyLabel()}'</kbd> to cycle through models
            </div>
          )}
        </ListboxOptions>
      </div>
    </Listbox>
  );
}
