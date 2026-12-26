import { PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import type { CouncilRoleConfig } from "./CouncilDialog";
import type { PlannerModel } from "./plannerModels";

interface Props {
  models: PlannerModel[];
  roles: CouncilRoleConfig[];
  maxRoles: number;
  onChange: (roles: CouncilRoleConfig[]) => void;
}

const field =
  "bg-input text-input-foreground border-input-border text-2xs focus:border-border-focus box-border min-w-0 max-w-full rounded border border-solid px-1.5 py-1 focus:outline-none";

export function PlannerRoles({ models, roles, maxRoles, onChange }: Props) {
  const [draft, setDraft] = useState("");
  const name = draft.trim();
  const duplicate = roles.some((role) => role.name === name);
  const full = roles.length >= maxRoles;
  const canAdd = Boolean(name) && !duplicate && !full;
  const missing = roles.some(
    (role) => !models.some((m) => m.title === role.modelTitle),
  );

  function addRole() {
    if (!canAdd) return;
    const shared = roles.every((r) => r.modelTitle === roles[0].modelTitle);
    const modelTitle = shared
      ? roles[0].modelTitle
      : models.find((m) => !m.problem)?.title ?? "";
    onChange([...roles, { name, modelTitle }]);
    setDraft("");
  }

  const options = models.map(({ title, problem }) => (
    <option key={title} value={title} disabled={!!problem}>
      {problem ? title + " — " + problem : title}
    </option>
  ));

  return (
    <section className="mb-2.5 min-w-0" aria-label="Roles and models">
      <div className="mb-1 flex min-w-0 flex-wrap items-center justify-between gap-1">
        <span className="text-description text-2xs uppercase tracking-wider">
          Roles &amp; Models ({roles.length}/{maxRoles})
        </span>
        {(models.length > 1 || (models.length > 0 && missing)) && (
          <select
            aria-label="Set all models"
            className={field + " flex-[1_1_120px] cursor-pointer"}
            value=""
            onChange={(e) => {
              const modelTitle = e.target.value;
              if (modelTitle)
                onChange(roles.map((role) => ({ ...role, modelTitle })));
            }}
          >
            <option value="">Set all models to…</option>
            {options}
          </select>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        {roles.map((role, index) => {
          const selected = models.find((m) => m.title === role.modelTitle);
          return (
            <div key={role.name} className="flex min-w-0 items-center gap-1">
              <span
                className="text-foreground text-2xs w-[34%] min-w-0 shrink-0 truncate font-medium"
                title={role.name}
              >
                {role.name}
              </span>
              <select
                className={field + " flex-1 cursor-pointer"}
                value={role.modelTitle}
                aria-label={`Model for ${role.name}`}
                aria-invalid={!selected || !!selected.problem}
                title={selected?.problem ?? role.modelTitle}
                onChange={(e) => {
                  const modelTitle = e.target.value;
                  onChange(
                    roles.map((r, i) =>
                      i === index ? { ...r, modelTitle } : r,
                    ),
                  );
                }}
              >
                {!selected && (
                  <option value={role.modelTitle} disabled>
                    {role.modelTitle
                      ? "Unavailable — " + role.modelTitle
                      : "No models"}
                  </option>
                )}
                {options}
              </select>
              {roles.length > 2 && (
                <button
                  type="button"
                  className="text-description hover:text-error shrink-0 cursor-pointer rounded border-0 bg-transparent p-1"
                  onClick={() => onChange(roles.filter((_, i) => i !== index))}
                  title="Remove role"
                  aria-label={`Remove ${role.name}`}
                >
                  <XMarkIcon aria-hidden="true" className="block h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex min-w-0 gap-1">
        <input
          aria-label="New role name"
          aria-invalid={duplicate}
          className={field + " placeholder:text-input-placeholder flex-1"}
          placeholder={full ? `Up to ${maxRoles} roles` : "Add role…"}
          disabled={full}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              addRole();
            }
          }}
        />
        <button
          type="button"
          className="text-description border-input-border bg-input hover:enabled:text-foreground shrink-0 rounded border border-solid px-1.5 disabled:opacity-40"
          onClick={addRole}
          disabled={!canAdd}
          aria-label="Add role"
        >
          <PlusIcon aria-hidden="true" className="block h-3 w-3" />
        </button>
      </div>
      {duplicate && (
        <p className="text-warning text-2xs mb-0 mt-1" role="alert">
          This role is already listed.
        </p>
      )}
    </section>
  );
}
