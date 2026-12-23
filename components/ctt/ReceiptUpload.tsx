"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import {
    deleteReceiptAction,
    getOwnReceiptUrlAction,
    uploadReceiptAction,
    type PayoutActionState,
} from "@/lib/ctt-payout-actions";
import {
    RECEIPT_CATEGORIES,
    RECEIPT_LIMIT,
    RECEIPT_MAX_BYTES,
    RECEIPT_MAX_LABEL,
    formatCents,
} from "@/lib/ctt-payout";
import { openBlankTab, showUrlInTab, closeTab } from "@/lib/browser/open-tab";
import type { CttReceipt } from "@/lib/supabase/types";

const initialState: PayoutActionState = {};

// Phone photos are often over the upload limit, so scale large ones down before sending.
async function shrinkImage(file: File): Promise<File | null> {
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const context = canvas.getContext("2d");
        if (!context) return null;
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
        return blob ? new File([blob], `${file.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" }) : null;
    } catch {
        return null;
    }
}

// travelOpen is false after the deadline: travel receipts can no longer be added or removed, but
// lodging ones can.
export default function ReceiptUpload({
    receipts,
    accent,
    travelOpen,
    travelDeadline,
}: {
    receipts: CttReceipt[];
    accent: "pink" | "sky";
    travelOpen: boolean;
    travelDeadline: string;
}) {
    const [state, formAction, pending] = useActionState(uploadReceiptAction, initialState);
    const [preparing, setPreparing] = useState(false);
    const [localError, setLocalError] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const total = receipts.reduce((sum, r) => sum + r.amount_cents, 0);
    const error = localError ?? state.error;
    const categories = travelOpen ? RECEIPT_CATEGORIES : RECEIPT_CATEGORIES.filter((c) => c.value !== "travel");

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        let file = data.get("receipt");
        if (!(file instanceof File)) return;
        setLocalError(null);
        if (file.size > RECEIPT_MAX_BYTES && file.type.startsWith("image/")) {
            setPreparing(true);
            file = (await shrinkImage(file)) ?? file;
            setPreparing(false);
        }
        if (file instanceof File && file.size > RECEIPT_MAX_BYTES) {
            setLocalError(`That file is ${(file.size / 1024 / 1024).toFixed(1)}MB. Receipts must be under ${RECEIPT_MAX_LABEL}.`);
            return;
        }
        data.set("receipt", file);
        startTransition(() => formAction(data));
    }

    async function view(id: string) {
        setBusyId(id);
        setLocalError(null);
        const newTab = openBlankTab();
        const result = await getOwnReceiptUrlAction(id);
        setBusyId(null);
        if (result.url) {
            showUrlInTab(newTab, result.url);
        } else {
            closeTab(newTab);
            setLocalError(result.error || "Could not open that receipt.");
        }
    }

    async function remove(id: string) {
        if (!window.confirm("Remove this receipt?")) return;
        setBusyId(id);
        setLocalError(null);
        const result = await deleteReceiptAction(id);
        setBusyId(null);
        if (result.error) setLocalError(result.error);
    }

    return (
        <div className="flex flex-col gap-4">
            <p className="text-ink-soft text-sm">
                Upload your travel and lodging receipts here, one at a time. We set stipends based on where you&apos;re
                traveling from.
            </p>
            {travelOpen ? (
                <div className="form-banner form-banner-success" role="note">
                    <strong>Deadline: {travelDeadline}.</strong> Travel receipts must be uploaded by then in
                    order to be paid out.
                </div>
            ) : (
                <div className="form-banner form-banner-error" role="note">
                    Travel receipts closed on {travelDeadline}. You can still upload lodging receipts.
                </div>
            )}

            {receipts.length > 0 && (
                <div className="flex flex-col">
                    {receipts.map((r) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2">
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-navy">
                                    {RECEIPT_CATEGORIES.find((c) => c.value === r.category)?.label} · {formatCents(r.amount_cents)}
                                </p>
                                <p className="field-hint break-words">{[r.note, r.file_name].filter(Boolean).join(" · ")}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => view(r.id)}
                                disabled={busyId === r.id}
                                className="text-pink-deep font-semibold text-sm underline underline-offset-2"
                            >
                                View
                            </button>
                            {(travelOpen || r.category !== "travel") && (
                                <button
                                    type="button"
                                    onClick={() => remove(r.id)}
                                    disabled={busyId === r.id}
                                    className="text-ink-faint font-semibold text-sm underline underline-offset-2"
                                >
                                    Remove
                                </button>
                            )}
                        </div>
                    ))}
                    <p className="text-sm font-semibold text-navy pt-2">Total uploaded: {formatCents(total)}</p>
                </div>
            )}

            {receipts.length < RECEIPT_LIMIT && (
                // Keyed on the count so the fields empty after each successful upload.
                <form key={receipts.length} onSubmit={handleSubmit} className="flex flex-col gap-4">
                    <div className="field">
                        <label className="field-label" htmlFor="receipt_category">Type</label>
                        <select className="field-select" id="receipt_category" name="category" defaultValue="" required>
                            <option value="" disabled>Select a type</option>
                            {categories.map((c) => (
                                <option key={c.value} value={c.value}>{c.label}</option>
                            ))}
                        </select>
                    </div>
                    <div className="field">
                        <label className="field-label" htmlFor="receipt_amount">Amount (USD)</label>
                        <input
                            className="field-input"
                            id="receipt_amount"
                            name="amount"
                            type="text"
                            inputMode="decimal"
                            placeholder="142.50"
                            required
                        />
                    </div>
                    <div className="field">
                        <label className="field-label" htmlFor="receipt_note">Note (optional)</label>
                        <input
                            className="field-input"
                            id="receipt_note"
                            name="note"
                            type="text"
                            maxLength={200}
                            placeholder="e.g. Amtrak from Boston, round trip"
                        />
                    </div>
                    <div className="field">
                        <label className="field-label" htmlFor="receipt_file">Receipt</label>
                        <input
                            className="field-input"
                            id="receipt_file"
                            name="receipt"
                            type="file"
                            accept="application/pdf,image/jpeg,image/png"
                            required
                        />
                        <span className="field-hint">PDF, JPG or PNG, {RECEIPT_MAX_LABEL} max</span>
                    </div>
                    <button type="submit" className={`btn-cqg btn-${accent} btn-sm w-fit`} disabled={pending || preparing}>
                        {pending || preparing ? "Uploading…" : "Upload receipt"}
                    </button>
                </form>
            )}

            {error && <div className="form-banner form-banner-error" role="alert">{error}</div>}
        </div>
    );
}
