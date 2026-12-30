"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { COMMENT_MAX } from "@/lib/limits";
import { useAction } from "./use-action";

export type ApprovalAction = {
  label: string;
  pendingLabel: string;
  action: (comment: string) => Promise<string | null>;
  // With a comment or a confirmation, the button opens a form first.
  comment?: { label: string; required: boolean };
  confirm?: ReactNode;
  hint?: string;
  disabled?: boolean;
  secondary?: boolean;
};

export function ApprovalPanel({ actions }: { actions: ApprovalAction[] }) {
  const [open, setOpen] = useState<ApprovalAction["label"] | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const { error, pending, run, clearError } = useAction();
  const form = actions.find(({ label }) => label === open);

  function start({ label, action }: ApprovalAction) {
    setRunning(label);
    run(() => action(comment), () => {
      setOpen(null);
      setComment("");
    });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (form) start(form);
  }

  if (form?.comment || form?.confirm) {
    return (
      <form className="section-form approval" onSubmit={onSubmit}>
        {form.confirm}
        {form.comment && (
          <label>
            {form.comment.label}{!form.comment.required && " (optional)"}
            <textarea
              autoFocus
              rows={4}
              required={form.comment.required}
              maxLength={COMMENT_MAX}
              value={comment}
              readOnly={pending}
              onChange={(event) => setComment(event.target.value)}
            />
          </label>
        )}
        {form.hint && <p className="hint">{form.hint}</p>}
        <div className="section-controls">
          <button type="submit" className="button" disabled={pending || (form.comment?.required && !comment.trim())}>
            {pending ? form.pendingLabel : form.label}
          </button>
          <button type="button" disabled={pending} onClick={() => setOpen(null)}>Cancel</button>
        </div>
        <div role="alert" className="error">{error}</div>
      </form>
    );
  }

  return (
    <div className="approval">
      <div className="section-controls">
        {actions.map((item) => (
          <button
            key={item.label}
            type="button"
            className={item.comment || item.secondary ? "button secondary" : "button"}
            disabled={pending || item.disabled}
            onClick={() => {
              clearError();
              if (item.comment || item.confirm) setOpen(item.label);
              else start(item);
            }}
          >
            {pending && running === item.label ? item.pendingLabel : item.label}
          </button>
        ))}
      </div>
      <div role="alert" className="error">{error}</div>
    </div>
  );
}
