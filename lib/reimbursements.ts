// Member reimbursements (migration 0030), shared by the member pages, the bank account review page and
// the server actions. Safe to import from client components: it only takes a Supabase client as an
// argument and never creates one.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUnitedStates, paymentHandleError } from "@/lib/ctt-payout";
import type { CqgPaymentDetails, CqgTier, Database, ReimbursementStatus } from "@/lib/supabase/types";

export const PURPOSE_MAX = 300;
export const STATUS_NOTE_MAX = 500;
// Requests one person can have waiting at once.
export const OPEN_REQUEST_LIMIT = 20;

export const REIMBURSEMENT_STATUSES: { value: ReimbursementStatus; label: string; tag: string }[] = [
    { value: "submitted", label: "Submitted", tag: "tag-sky" },
    { value: "needs_info", label: "Needs info", tag: "tag-pink" },
    { value: "paid", label: "Paid", tag: "tag-lime" },
    { value: "declined", label: "Declined", tag: "tag-outline" },
];

export function reimbursementStatus(value: ReimbursementStatus) {
    return REIMBURSEMENT_STATUSES.find((s) => s.value === value) ?? REIMBURSEMENT_STATUSES[0];
}

// These two leave the member wondering what to do unless they come with an explanation.
export function statusNeedsNote(status: ReimbursementStatus): boolean {
    return status === "needs_info" || status === "declined";
}

export function canRequestReimbursement(tier: CqgTier): boolean {
    return tier === "member" || tier === "senior_advisor" || tier === "admin";
}

export function formatRequestDate(iso: string): string {
    return new Date(iso).toLocaleDateString("en-US", {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        year: "numeric",
    });
}

type PaymentValues = Omit<CqgPaymentDetails, "profile_id" | "updated_at">;

export function parsePaymentDetails(formData: FormData): { values: PaymentValues } | { error: string } {
    const text = (name: string, max: number) => String(formData.get(name) || "").trim().slice(0, max);

    const venmo = text("venmo", 41).replace(/^@/, "");
    const zelle = text("zelle", 120);
    const line1 = text("address_line1", 160);
    const line2 = text("address_line2", 160);
    const city = text("city", 120);
    const state = text("state_region", 120);
    const postal = text("postal_code", 20);
    const country = text("country", 80);
    // Country is filled in by default, so on its own it doesn't count as an address.
    const hasAddress = Boolean(line1 || line2 || city || state || postal);

    if (!venmo && !zelle && !hasAddress) return { error: "Give at least one: Venmo, Zelle or a mailing address." };
    const handleError = paymentHandleError(zelle, venmo);
    if (handleError) return { error: handleError };
    if (hasAddress && (!line1 || !city || !country)) {
        return { error: "Finish the mailing address (street, city and country), or clear it." };
    }
    if (hasAddress && isUnitedStates(country) && (!state || !postal)) {
        return { error: "US addresses need a state and ZIP code." };
    }

    return {
        values: {
            venmo: venmo || null,
            zelle: zelle || null,
            address_line1: line1 || null,
            address_line2: line2 || null,
            city: city || null,
            state_region: state || null,
            postal_code: postal || null,
            country: hasAddress ? country : null,
        },
    };
}

// Label and value for each payment method the person gave.
export function paymentRows(details: CqgPaymentDetails | null): [string, string][] {
    if (!details) return [];
    const rows: [string, string][] = [];
    if (details.venmo) rows.push(["Venmo", `@${details.venmo}`]);
    if (details.zelle) rows.push(["Zelle", details.zelle]);
    if (details.address_line1) {
        const cityLine = [details.city, [details.state_region, details.postal_code].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join(", ");
        rows.push([
            "Mailing address",
            [details.address_line1, details.address_line2, cityLine, details.country].filter(Boolean).join("\n"),
        ]);
    }
    return rows;
}

// Deleting an account cascades to the request rows but not to the stored receipts, so remove those
// first. Best-effort: needs the service-role client.
export async function removeReimbursementFiles(admin: SupabaseClient<Database>, profileId: string): Promise<void> {
    const { data } = await admin
        .from("cqg_reimbursements")
        .select("file_path")
        .eq("profile_id", profileId)
        .overrideTypes<{ file_path: string }[], { merge: false }>();
    if (data?.length) await admin.storage.from("receipts").remove(data.map((r) => r.file_path));
}
