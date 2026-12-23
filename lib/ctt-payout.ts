// Prize and reimbursement details for accepted CTT competitors (migration 0024), shared by both
// portals, the admin screens and the exports. Safe to import from client components: it only
// takes a Supabase client as an argument and never creates one.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CttApplication, CttPayoutInfo, CttReceipt, CttReceiptCategory, Database } from "@/lib/supabase/types";

// Both statuses show as "Accepted" on the dashboard.
export const PAYOUT_STATUSES = ["accepted", "approved"] as const;

export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
export const RECEIPT_MAX_LABEL = "4MB";
export const RECEIPT_LIMIT = 20;
export const RECEIPT_MAX_CENTS = 10_000 * 100;
export const RECEIPT_CATEGORIES: { value: CttReceiptCategory; label: string }[] = [
    { value: "travel", label: "Travel" },
    { value: "lodging", label: "Lodging" },
];

// Payout details, and travel receipts, must be in by this moment to be paid out: Saturday, December 12,
// 2026 at 11:59 PM Eastern (EST, UTC-5). Lodging receipts have no deadline. Always check on the
// server: the dashboards and the actions both call payoutFormOpen() or travelUploadOpen()
// when they run.
export const PAYOUT_DEADLINE_MS = new Date("2026-12-12T23:59:59-05:00").getTime();
export const PAYOUT_DEADLINE_LABEL = "Saturday, December 12 at 11:59 PM ET";

export function payoutOpen(): boolean {
    return Date.now() <= PAYOUT_DEADLINE_MS;
}

// Travel receipts reopen until Tuesday, January 5, 2027 at 11:59 PM Eastern, only for competitors who
// asked for travel help and gave payout details but uploaded nothing before the original deadline.
export const LATE_DEADLINE_MS = new Date("2027-01-05T23:59:59-05:00").getTime();
export const LATE_DEADLINE_LABEL = "Tuesday, January 5 at 11:59 PM ET";

// Applications (all on a competition team, all asked for travel help) that missed the payout form. It is
// reopened for them until the late deadline, and travel uploads open once they have filled it in.
const LATE_PAYOUT_APPLICATION_IDS: readonly string[] = [
    "29f9a7ba-9fff-4a04-8105-9ba17b0984c6",
    "41c61e2d-dbe9-4b70-ac17-01950a843a05",
    "47bd35b6-f8e9-4c4b-b13e-3a24560f3ca4",
    "4cfbcc2e-4dea-43ac-9f64-301187aad136",
    "9140c255-dc5e-4104-9858-38d0c0409cf3",
    "9406a5bb-a7f7-40ae-a96f-8466fb7d8203",
    "c8be4f3f-bf76-4939-a913-99fa1e87f44c",
];

// Applications that gave payout details but aren't eligible for travel reimbursement, so the late travel
// extension doesn't apply to them.
const LATE_TRAVEL_EXCLUDED_APPLICATION_IDS: readonly string[] = ["ba704e4c-4dfa-4ce1-af15-b9cdb46fe7d6"];

// Applications that uploaded travel receipts before the original deadline but still owe us one, so the
// late travel extension applies to them too.
const LATE_TRAVEL_REOPENED_APPLICATION_IDS: readonly string[] = ["f23a47a8-2739-4689-b071-539e38313f6a"];

type PayoutEligibility = { application: Pick<CttApplication, "id"> };

export function payoutFormOpen({ application }: PayoutEligibility): boolean {
    return payoutOpen() || (Date.now() <= LATE_DEADLINE_MS && LATE_PAYOUT_APPLICATION_IDS.includes(application.id));
}

// The payout form deadline that applies to this competitor, for display.
export function payoutDeadlineLabel({ application }: PayoutEligibility): string {
    return !payoutOpen() && LATE_PAYOUT_APPLICATION_IDS.includes(application.id)
        ? LATE_DEADLINE_LABEL
        : PAYOUT_DEADLINE_LABEL;
}

type TravelEligibility = {
    application: Pick<CttApplication, "id" | "status" | "travel_needed">;
    info: object | null;
    receipts: Pick<CttReceipt, "uploaded_at">[];
};

function hasLateTravelExtension({ application, info, receipts }: TravelEligibility): boolean {
    return (
        isAcceptedCompetitor(application.status) &&
        application.travel_needed === true &&
        !LATE_TRAVEL_EXCLUDED_APPLICATION_IDS.includes(application.id) &&
        info !== null &&
        (LATE_TRAVEL_REOPENED_APPLICATION_IDS.includes(application.id) ||
            receipts.every((r) => new Date(r.uploaded_at).getTime() > PAYOUT_DEADLINE_MS))
    );
}

export function travelUploadOpen(payout: TravelEligibility): boolean {
    return payoutOpen() || (Date.now() <= LATE_DEADLINE_MS && hasLateTravelExtension(payout));
}

// The travel deadline that applies to this competitor, for display.
export function travelDeadlineLabel(payout: TravelEligibility): string {
    return !payoutOpen() && hasLateTravelExtension(payout) ? LATE_DEADLINE_LABEL : PAYOUT_DEADLINE_LABEL;
}

export function isAcceptedCompetitor(status: CttApplication["status"]): boolean {
    return (PAYOUT_STATUSES as readonly string[]).includes(status);
}

// Accepted competitors can upload reimbursement receipts in either portal. Lodging is available
// even after the travel/payout deadline.
export function canUploadReceipts(
    app: Pick<CttApplication, "status">
): boolean {
    return isAcceptedCompetitor(app.status);
}

export interface CttPayout {
    application: CttApplication;
    info: CttPayoutInfo | null;
    receipts: CttReceipt[];
}

// The signed-in user's payout details, or null if they aren't an accepted competitor. Also null if
// the lookup fails (for example before migration 0024 has run), so that a database problem never
// locks anyone out of their dashboard.
export async function loadCttPayout(client: SupabaseClient<Database>, userId: string): Promise<CttPayout | null> {
    const { data: application, error: applicationError } = await client
        .from("ctt_applications")
        .select("*")
        .or(`cqg_profile_id.eq.${userId},ctt_profile_id.eq.${userId}`)
        .in("status", [...PAYOUT_STATUSES])
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle()
        .overrideTypes<CttApplication, { merge: false }>();

    if (applicationError) console.error("[ctt payout] application lookup failed:", applicationError);
    if (!application) return null;

    const [info, receipts] = await Promise.all([
        client
            .from("ctt_payout_info")
            .select("*")
            .eq("application_id", application.id)
            .maybeSingle()
            .overrideTypes<CttPayoutInfo, { merge: false }>(),
        client
            .from("ctt_receipts")
            .select("*")
            .eq("application_id", application.id)
            .order("uploaded_at")
            .overrideTypes<CttReceipt[], { merge: false }>(),
    ]);

    if (info.error || receipts.error) {
        console.error("[ctt payout] lookup failed:", info.error ?? receipts.error);
        return null;
    }

    return { application, info: info.data, receipts: receipts.data ?? [] };
}

export type PayoutInfoValues = Omit<CttPayoutInfo, "application_id" | "created_at" | "updated_at">;

export function isUnitedStates(country: string): boolean {
    return /^(us|usa|u\.s\.|u\.s\.a\.|united states( of america)?)$/i.test(country.trim());
}

function digits(value: string): number {
    return value.replace(/\D/g, "").length;
}

// Checks the Zelle and Venmo handles someone typed. Either may be empty.
export function paymentHandleError(zelle: string, venmo: string): string | null {
    const zelleIsEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(zelle);
    const zelleIsPhone = /^[0-9+().\-\s]+$/.test(zelle) && digits(zelle) >= 10 && digits(zelle) <= 15;
    if (zelle && !zelleIsEmail && !zelleIsPhone) return "For Zelle, enter the email or phone number it's linked to.";
    if (venmo && !/^[A-Za-z0-9_.-]{2,40}$/.test(venmo)) {
        return "For Venmo, enter your username (letters, numbers, dashes or underscores).";
    }
    return null;
}

export function parsePayoutInfo(formData: FormData): { values: PayoutInfoValues } | { error: string } {
    const text = (name: string, max = 120) => String(formData.get(name) || "").trim().slice(0, max);

    const legal_name = text("legal_name");
    const phone = text("phone", 30);
    const address_line1 = text("address_line1", 160);
    const address_line2 = text("address_line2", 160);
    const city = text("city");
    const state_region = text("state_region");
    const postal_code = text("postal_code", 20);
    const country = text("country", 80);
    const zelle = text("zelle");
    const venmo = text("venmo", 41).replace(/^@/, "");

    if (!legal_name || !phone || !address_line1 || !city || !country) {
        return { error: "Please fill in your legal name, phone number and mailing address." };
    }
    if (isUnitedStates(country) && (!state_region || !postal_code)) {
        return { error: "US addresses need a state and ZIP code." };
    }
    if (!/^[0-9+().\-\s]+$/.test(phone) || digits(phone) < 7 || digits(phone) > 15) {
        return { error: "Please enter a valid phone number." };
    }
    const handleError = paymentHandleError(zelle, venmo);
    if (handleError) return { error: handleError };

    return {
        values: {
            legal_name,
            phone,
            address_line1,
            address_line2: address_line2 || null,
            city,
            state_region: state_region || null,
            postal_code: postal_code || null,
            country,
            zelle: zelle || null,
            venmo: venmo || null,
        },
    };
}

// "12", "12.5", "$1,204.99" -> cents. Null if it isn't a positive dollar amount within the limit.
export function parseAmountCents(raw: string): number | null {
    const cleaned = raw.trim().replace(/^\$/, "").replace(/,/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
    const cents = Math.round(Number(cleaned) * 100);
    return cents > 0 && cents <= RECEIPT_MAX_CENTS ? cents : null;
}

export function formatCents(cents: number): string {
    return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

// Trust the file's own header rather than the type the browser reports.
export async function sniffReceiptType(
    file: Blob
): Promise<{ extension: "pdf" | "jpg" | "png"; contentType: string } | null> {
    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { extension: "jpg", contentType: "image/jpeg" };
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
        return { extension: "png", contentType: "image/png" };
    }
    if (new TextDecoder("latin1").decode(head).includes("%PDF-")) return { extension: "pdf", contentType: "application/pdf" };
    return null;
}

// Deleting an account cascades to the receipt rows but not to the stored files, so remove those
// first. Best-effort: needs the service-role client.
export async function removeReceiptFiles(admin: SupabaseClient<Database>, userId: string): Promise<void> {
    const { data: apps } = await admin
        .from("ctt_applications")
        .select("id")
        .or(`cqg_profile_id.eq.${userId},ctt_profile_id.eq.${userId}`)
        .overrideTypes<{ id: string }[], { merge: false }>();
    if (!apps?.length) return;

    const { data: receipts } = await admin
        .from("ctt_receipts")
        .select("file_path")
        .in("application_id", apps.map((a) => a.id))
        .overrideTypes<{ file_path: string }[], { merge: false }>();
    if (receipts?.length) await admin.storage.from("receipts").remove(receipts.map((r) => r.file_path));
}
