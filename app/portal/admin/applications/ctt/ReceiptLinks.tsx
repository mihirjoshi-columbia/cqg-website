"use client";

import { useState } from "react";
import { getCttReceiptUrlAction } from "./actions";
import { openBlankTab, showUrlInTab, closeTab } from "@/lib/browser/open-tab";
import { formatCents } from "@/lib/ctt-payout";
import type { CttReceipt } from "@/lib/supabase/types";

export type ReceiptSummary = Pick<CttReceipt, "id" | "category" | "amount_cents" | "note">;

// A competitor's receipts and their total; each one opens the file.
export default function ReceiptLinks({ receipts }: { receipts: ReceiptSummary[] }) {
    const [loadingId, setLoadingId] = useState<string | null>(null);

    async function open(id: string) {
        setLoadingId(id);
        const newTab = openBlankTab();
        const result = await getCttReceiptUrlAction(id);
        setLoadingId(null);
        if (result.url) {
            showUrlInTab(newTab, result.url);
        } else {
            closeTab(newTab);
            alert(result.error || "Could not open receipt.");
        }
    }

    const total = receipts.reduce((sum, r) => sum + r.amount_cents, 0);

    return (
        <details className="whitespace-nowrap">
            <summary className="cursor-pointer font-semibold text-sm">
                {formatCents(total)} ({receipts.length})
            </summary>
            <div className="flex flex-col items-start gap-1 mt-1">
                {receipts.map((r) => (
                    <button
                        key={r.id}
                        type="button"
                        onClick={() => open(r.id)}
                        disabled={loadingId === r.id}
                        title={r.note ?? undefined}
                        className="text-pink-deep font-semibold text-sm underline underline-offset-2"
                    >
                        {loadingId === r.id ? "Opening…" : `${r.category === "travel" ? "Travel" : "Lodging"} ${formatCents(r.amount_cents)}`}
                    </button>
                ))}
            </div>
        </details>
    );
}
