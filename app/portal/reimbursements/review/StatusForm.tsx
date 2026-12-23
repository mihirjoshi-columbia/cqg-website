"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { setReimbursementStatusAction, type ReimbursementActionState } from "@/lib/reimbursement-actions";
import { REIMBURSEMENT_STATUSES, STATUS_NOTE_MAX, statusNeedsNote } from "@/lib/reimbursements";
import { useReviewNotice } from "./ReviewNotice";
import type { ReimbursementStatus } from "@/lib/supabase/types";

const initialState: ReimbursementActionState = {};

export default function StatusForm({
    id,
    label,
    status,
    note,
    updatedAt,
}: {
    id: string;
    // Names the request in the message shown after saving.
    label: string;
    status: ReimbursementStatus;
    note: string | null;
    updatedAt: string;
}) {
    const notify = useReviewNotice();
    const [state, formAction, pending] = useActionState(async (prev: ReimbursementActionState, data: FormData) => {
        notify(null);
        const result = await setReimbursementStatusAction(prev, data);
        if (result.success) notify(`${label}: ${result.success}`);
        return result;
    }, initialState);
    const [selected, setSelected] = useState(status);
    const [text, setText] = useState(note ?? "");
    const needsNote = statusNeedsNote(selected);

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
    }

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="updated_at" value={updatedAt} />
            <div className="field">
                <label className="field-label" htmlFor={`status_${id}`}>Status</label>
                <select
                    className="field-select"
                    id={`status_${id}`}
                    name="status"
                    value={selected}
                    onChange={(e) => {
                        setSelected(e.target.value as ReimbursementStatus);
                        // A note written for one status rarely fits the next.
                        setText(e.target.value === status ? (note ?? "") : "");
                    }}
                >
                    {REIMBURSEMENT_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                </select>
            </div>
            <div className="field">
                <label className="field-label" htmlFor={`note_${id}`}>
                    {selected === "declined" ? "Reason" : selected === "needs_info" ? "What you need" : "Note (optional)"}
                </label>
                <textarea
                    className="field-textarea"
                    id={`note_${id}`}
                    name="note"
                    style={{ minHeight: "4rem" }}
                    maxLength={STATUS_NOTE_MAX}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    required={needsNote}
                />
                <span className="field-hint">The member sees this, and it goes in the email they get.</span>
            </div>
            {!pending && state.error && <div className="form-banner form-banner-error" role="alert">{state.error}</div>}
            <button type="submit" className="btn-cqg btn-lime btn-sm w-fit" disabled={pending}>
                {pending ? "Saving…" : "Save and email member"}
            </button>
        </form>
    );
}
