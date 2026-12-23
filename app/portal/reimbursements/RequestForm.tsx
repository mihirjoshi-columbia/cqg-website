"use client";

import { startTransition, useActionState, useRef, useState, type FormEvent } from "react";
import {
    answerReimbursementAction,
    submitReimbursementAction,
    type ReimbursementActionState,
} from "@/lib/reimbursement-actions";
import { RECEIPT_MAX_BYTES, RECEIPT_MAX_LABEL } from "@/lib/ctt-payout";
import { PURPOSE_MAX } from "@/lib/reimbursements";
import { shrinkImage } from "@/lib/browser/shrink-image";
import type { CqgReimbursement } from "@/lib/supabase/types";

const initialState: ReimbursementActionState = {};

// A new request, or with `request`, the member's changes to one marked "needs info".
export default function RequestForm({ request }: { request?: CqgReimbursement }) {
    const formRef = useRef<HTMLFormElement>(null);
    const [preparing, setPreparing] = useState(false);
    const [localError, setLocalError] = useState<string | null>(null);
    const [state, formAction, pending] = useActionState(async (prev: ReimbursementActionState, data: FormData) => {
        const result = await (request ? answerReimbursementAction : submitReimbursementAction)(prev, data);
        // Empty the form once a new request is in; on an error, what they typed stays.
        if (result.success && !request) formRef.current?.reset();
        return result;
    }, initialState);
    const busy = pending || preparing;
    const error = localError ?? state.error;
    const id = request?.id ?? "new";

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        let file = data.get("receipt");
        setLocalError(null);
        if (file instanceof File && file.size > RECEIPT_MAX_BYTES && file.type.startsWith("image/")) {
            setPreparing(true);
            file = (await shrinkImage(file)) ?? file;
            setPreparing(false);
            data.set("receipt", file);
        }
        if (file instanceof File && file.size > RECEIPT_MAX_BYTES) {
            setLocalError(`That file is ${(file.size / 1024 / 1024).toFixed(1)}MB. Receipts must be under ${RECEIPT_MAX_LABEL}.`);
            return;
        }
        startTransition(() => formAction(data));
    }

    return (
        <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4">
            {request && <input type="hidden" name="id" value={request.id} />}
            <div className="field">
                <label className="field-label" htmlFor={`receipt_${id}`}>{request ? "New receipt (optional)" : "Receipt"}</label>
                <input
                    className="field-input"
                    id={`receipt_${id}`}
                    name="receipt"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    required={!request}
                />
                <span className="field-hint">
                    PDF, JPG or PNG, {RECEIPT_MAX_LABEL} max{request ? ". Leave empty to keep the current one." : ""}
                </span>
            </div>
            <div className="field">
                <label className="field-label" htmlFor={`purpose_${id}`}>Purpose</label>
                <input
                    className="field-input"
                    id={`purpose_${id}`}
                    name="purpose"
                    type="text"
                    maxLength={PURPOSE_MAX}
                    placeholder="e.g. Pizza for the October general meeting"
                    defaultValue={request?.purpose}
                    required
                />
            </div>
            <div className="field">
                <label className="field-label" htmlFor={`amount_${id}`}>Amount (USD)</label>
                <input
                    className="field-input"
                    id={`amount_${id}`}
                    name="amount"
                    type="text"
                    inputMode="decimal"
                    placeholder="142.50"
                    defaultValue={request ? (request.amount_cents / 100).toFixed(2) : undefined}
                    required
                />
            </div>
            {error && <div className="form-banner form-banner-error" role="alert">{error}</div>}
            {!error && !busy && state.success && (
                <div className="form-banner form-banner-success" role="status">{state.success}</div>
            )}
            <button type="submit" className="btn-cqg btn-sky btn-sm w-fit" disabled={busy}>
                {busy ? "Sending…" : request ? "Send changes" : "Submit request"}
            </button>
        </form>
    );
}
