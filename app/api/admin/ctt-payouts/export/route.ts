import { CTT_APPLICATION_SELECT, travelLodgingLabel, type CttApplicationRow } from "@/lib/ctt-application";
import { PAYOUT_STATUSES, canUploadReceipts } from "@/lib/ctt-payout";
import { fetchAllPages, signedUrlMap } from "@/lib/supabase/helpers";
import { requireAdmin } from "@/lib/admin";
import { buildCsv, csvResponse } from "@/lib/csv";
import { isTestAccount } from "@/lib/test-accounts";
import { NextResponse } from "next/server";
import type { CttPayoutInfo, CttReceipt } from "@/lib/supabase/types";

const LINK_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export const maxDuration = 60;

// Competitors type these values, so stop a spreadsheet from running one as a formula.
function safeText(value: string | null | undefined): string {
    const text = value ?? "";
    return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

type ReceiptRow = CttReceipt & { application: CttApplicationRow };

// /api/admin/ctt-payouts/export            one row per accepted competitor
// /api/admin/ctt-payouts/export?type=receipts   one row per uploaded receipt
export async function GET(request: Request) {
    const { admin } = await requireAdmin();
    const wantsReceipts = new URL(request.url).searchParams.get("type") === "receipts";
    const today = new Date().toISOString().slice(0, 10);

    try {
        const allReceipts = await fetchAllPages<ReceiptRow>((from, to) =>
            admin
                .from("ctt_receipts")
                .select(`*, application:ctt_applications(${CTT_APPLICATION_SELECT})`)
                .order("uploaded_at")
                .order("id")
                .range(from, to)
                .overrideTypes<ReceiptRow[], { merge: false }>()
        );
        const isTest = (app: CttApplicationRow) => isTestAccount((app.cqg ?? app.ctt)?.email);
        const receipts = allReceipts.filter((r) => !isTest(r.application));
        const infos = await fetchAllPages<CttPayoutInfo>((from, to) =>
            admin
                .from("ctt_payout_info")
                .select("*")
                .order("application_id")
                .range(from, to)
                .overrideTypes<CttPayoutInfo[], { merge: false }>()
        );
        const infoByApplication = new Map(infos.map((i) => [i.application_id, i]));

        if (wantsReceipts) {
            const links = await signedUrlMap(admin, "receipts", receipts.map((r) => r.file_path), LINK_TTL_SECONDS);
            const rows = receipts.map((r) => {
                const applicant = r.application.cqg ?? r.application.ctt;
                return [
                    safeText(applicant?.name),
                    safeText(applicant?.email),
                    safeText(r.application.college),
                    safeText(infoByApplication.get(r.application_id)?.legal_name),
                    r.application.status,
                    r.category === "travel" ? "Travel" : "Lodging",
                    dollars(r.amount_cents),
                    safeText(r.note),
                    safeText(r.file_name),
                    r.uploaded_at,
                    links.get(r.file_path) ?? "",
                ];
            });
            const columns = [
                "Name", "Email", "College", "Legal Name", "Status", "Type", "Amount (USD)", "Note",
                "File Name", "Uploaded At", "Receipt Link (7 days)",
            ];
            return csvResponse(buildCsv(columns, rows), `ctt-receipts-${today}.csv`);
        }

        const apps = await fetchAllPages<CttApplicationRow>((from, to) =>
            admin
                .from("ctt_applications")
                .select(CTT_APPLICATION_SELECT)
                .in("status", [...PAYOUT_STATUSES])
                .order("submitted_at", { ascending: false })
                .order("id")
                .range(from, to)
                .overrideTypes<CttApplicationRow[], { merge: false }>()
        );

        const rows = apps.filter((app) => !isTest(app)).map((app) => {
            const applicant = app.cqg ?? app.ctt;
            const info = infoByApplication.get(app.id);
            const own = receipts.filter((r) => r.application_id === app.id);
            const sum = (category?: CttReceipt["category"]) =>
                own.filter((r) => !category || r.category === category).reduce((total, r) => total + r.amount_cents, 0);
            // One cell for envelopes; it also keeps the leading zeros of ZIP codes in spreadsheets.
            const fullAddress = info
                ? [
                      info.address_line1,
                      info.address_line2,
                      info.city,
                      [info.state_region, info.postal_code].filter(Boolean).join(" "),
                      info.country,
                  ].filter(Boolean).join(", ")
                : "";
            return [
                safeText(applicant?.name),
                safeText(applicant?.email),
                app.applicant_type === "cqg_member" ? "CQG member" : "External",
                safeText(app.college),
                info ? "Yes" : "No",
                safeText(info?.legal_name),
                safeText(info?.phone),
                safeText(info?.address_line1),
                safeText(info?.address_line2),
                safeText(info?.city),
                safeText(info?.state_region),
                safeText(info?.postal_code),
                safeText(info?.country),
                safeText(fullAddress),
                safeText(info?.zelle),
                safeText(info?.venmo),
                travelLodgingLabel(app, "travel_needed"),
                travelLodgingLabel(app, "lodging_needed"),
                canUploadReceipts(app) ? "Yes" : "No",
                own.length,
                dollars(sum("travel")),
                dollars(sum("lodging")),
                dollars(sum()),
                info?.updated_at ?? "",
            ];
        });
        const columns = [
            "Name", "Email", "Applicant Type", "College", "Details Submitted?", "Legal Name", "Phone",
            "Address Line 1", "Address Line 2", "City", "State/Region", "Postal Code", "Country",
            "Full Mailing Address", "Zelle", "Venmo", "Needs Travel?", "Needs Lodging?", "Receipt Upload?",
            "Receipts", "Travel Total (USD)", "Lodging Total (USD)", "Receipts Total (USD)", "Details Updated At",
        ];
        return csvResponse(buildCsv(columns, rows), `ctt-payout-info-${today}.csv`);
    } catch (error) {
        console.error("[admin] ctt payout export failed:", error);
        return NextResponse.json(
            { error: "Could not build the export. Check that migration 0024 has been run." },
            { status: 500 }
        );
    }
}
