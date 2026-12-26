import { useState } from "react";
import { Button } from "../ui";

/** Lab sends one read-only runtime prompt. The SDK planner lives in Core. */
export function LabVerificationForm({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (task: string) => void;
}) {
  const [task, setTask] = useState("");
  const submit = () => {
    if (task.trim()) onSubmit(task.trim());
  };
  return (
    <div className="flex flex-col gap-3 p-2 text-xs">
      <label
        htmlFor="lab-verification-task"
        className="text-foreground font-medium"
      >
        Candidate answer or claim to verify
      </label>
      <textarea
        id="lab-verification-task"
        className="bg-input text-input-foreground border-input-border box-border w-full rounded border border-solid p-2 text-xs"
        rows={5}
        placeholder="Paste a candidate and the criteria it must satisfy…"
        autoFocus
        value={task}
        onChange={(e) => setTask(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
        }}
      />
      <p className="text-description m-0 leading-relaxed">
        This prepares one read-only verification prompt. Choose BVC to compare
        new plans.
      </p>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" disabled={!task.trim()} onClick={submit}>
          Prepare check
        </Button>
      </div>
    </div>
  );
}
