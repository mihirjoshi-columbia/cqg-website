"use client";

import { useState } from "react";
import { getReimbursementReceiptUrlAction } from "@/lib/reimbursement-actions";
import { closeTab, openBlankTab, showUrlInTab } from "@/lib/browser/open-tab";

export default function ReceiptButton({ id }: { id: string }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function view() {
        setBusy(true);
        setError(null);
        const tab = openBlankTab();
        const result = await getReimbursementReceiptUrlAction(id);
        setBusy(false);
        if (result.url) {
            showUrlInTab(tab, result.url);
        } else {
            closeTab(tab);
            setError(result.error || "Could not open the receipt.");
        }
    }

    return (
        <>
            <button
                type="button"
                onClick={view}
                disabled={busy}
                className="text-pink-deep font-semibold text-sm underline underline-offset-2 w-fit"
            >
                View receipt
            </button>
            {error && <span className="field-hint" role="alert">{error}</span>}
        </>
    );
}
