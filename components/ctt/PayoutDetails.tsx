"use client";

import { useState } from "react";
import PayoutInfoForm from "./PayoutInfoForm";
import { PAYOUT_DEADLINE_LABEL } from "@/lib/ctt-payout";
import type { CttPayoutInfo } from "@/lib/supabase/types";

// The saved details, with a button to edit them. The parent keys this on updated_at, so a
// successful save drops back to the summary.
export default function PayoutDetails({
    info,
    accent,
    editable,
}: {
    info: CttPayoutInfo;
    accent: "pink" | "sky";
    editable: boolean;
}) {
    const [editing, setEditing] = useState(false);

    if (editing && editable) {
        return <PayoutInfoForm info={info} accent={accent} onCancel={() => setEditing(false)} />;
    }

    const cityLine = [info.city, [info.state_region, info.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    const rows: [string, string][] = [
        ["Legal name", info.legal_name],
        ["Phone", info.phone],
        ["Mailing address", [info.address_line1, info.address_line2, cityLine, info.country].filter(Boolean).join("\n")],
        ["Zelle", info.zelle ?? "Not provided"],
        ["Venmo", info.venmo ? `@${info.venmo}` : "Not provided"],
    ];

    return (
        <div className="flex flex-col gap-3">
            <dl className="flex flex-col gap-3">
                {rows.map(([label, value]) => (
                    <div key={label}>
                        <dt className="field-label">{label}</dt>
                        <dd className="text-sm text-navy whitespace-pre-line break-words">{value}</dd>
                    </div>
                ))}
            </dl>
            {editable ? (
                <>
                    <button type="button" onClick={() => setEditing(true)} className="btn-cqg btn-outline-navy btn-sm w-fit">
                        Edit details
                    </button>
                    <p className="field-hint">You can edit your details until {PAYOUT_DEADLINE_LABEL}.</p>
                </>
            ) : (
                <p className="field-hint">
                    Payout details closed on {PAYOUT_DEADLINE_LABEL}, so they can&apos;t be edited. Email us if
                    something is wrong.
                </p>
            )}
        </div>
    );
}
