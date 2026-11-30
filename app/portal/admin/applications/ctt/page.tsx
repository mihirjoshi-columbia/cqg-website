import { requireAdmin } from "@/lib/admin";
import { CTT_APPLICATION_SELECT, travelLodgingLabel, type CttApplicationRow } from "@/lib/ctt-application";
import { fetchAllPages } from "@/lib/supabase/helpers";
import { isAcceptedCompetitor } from "@/lib/ctt-payout";
import { isTestAccount } from "@/lib/test-accounts";
import type { CttReceipt } from "@/lib/supabase/types";
import CttApplicationsTable, { type CttRow } from "./CttApplicationsTable";

export const metadata = { title: "CTT Applications — CQG Admin" };

export default async function CttApplicationsPage() {
    const { supabase } = await requireAdmin();

    // The API returns at most 1,000 rows per request, so read it in pages.
    const apps = await fetchAllPages<CttApplicationRow>((from, to) =>
        supabase
            .from("ctt_applications")
            .select(CTT_APPLICATION_SELECT)
            .order("submitted_at", { ascending: false })
            .order("id")
            .range(from, to)
            .overrideTypes<CttApplicationRow[], { merge: false }>()
    );

    // Which applications have payout details, and their receipts. Null if the tables can't be read
    // (before migration 0024 has run), so the rest of the page still works.
    const payouts = await Promise.all([
        fetchAllPages<{ application_id: string }>((from, to) =>
            supabase
                .from("ctt_payout_info")
                .select("application_id")
                .order("application_id")
                .range(from, to)
                .overrideTypes<{ application_id: string }[], { merge: false }>()
        ),
        fetchAllPages<CttReceipt>((from, to) =>
            supabase
                .from("ctt_receipts")
                .select("*")
                .order("uploaded_at")
                .order("id")
                .range(from, to)
                .overrideTypes<CttReceipt[], { merge: false }>()
        ),
    ]).catch((error) => {
        console.error("[admin] ctt payout lookup failed:", error);
        return null;
    });
    const withDetails = new Set(payouts?.[0].map((i) => i.application_id));
    const receiptsByApplication = new Map<string, CttReceipt[]>();
    for (const receipt of payouts?.[1] ?? []) {
        const list = receiptsByApplication.get(receipt.application_id) ?? [];
        list.push(receipt);
        receiptsByApplication.set(receipt.application_id, list);
    }

    // Plain data for the table (sorting and filtering run in the browser).
    const listed = apps.filter((app) => !isTestAccount((app.cqg ?? app.ctt)?.email));
    const rows: CttRow[] = listed.map((app) => {
        const applicant = app.cqg ?? app.ctt;
        return {
            id: app.id,
            applicantName: applicant?.name ?? "",
            applicantEmail: applicant?.email ?? "",
            applicantType: app.applicant_type,
            college: app.college,
            major: app.major,
            gradYear: app.grad_year,
            gender: app.gender,
            priorInternship: app.prior_internship,
            internshipLinedUp: app.internship_lined_up,
            internshipLocation: app.internship_location,
            travel: travelLodgingLabel(app, "travel_needed"),
            lodging: travelLodgingLabel(app, "lodging_needed"),
            cycle: app.cycle?.label ?? app.cycle_id,
            hasResume: Boolean(applicant?.resume_path),
            cqgProfileId: app.cqg_profile_id,
            cttProfileId: app.ctt_profile_id,
            status: app.status,
            detailsComplete: app.details_complete !== false,
            offerExpiresAt: app.offer_expires_at,
            payoutInfo: !payouts
                ? "—"
                : withDetails.has(app.id)
                  ? "Filled in"
                  : isAcceptedCompetitor(app.status)
                    ? "Missing"
                    : "—",
            receipts: (receiptsByApplication.get(app.id) ?? []).map(({ id, category, amount_cents, note }) => ({
                id,
                category,
                amount_cents,
                note,
            })),
        };
    });

    return (
        <>
            {!payouts && (
                <div className="form-banner form-banner-error mb-4">
                    Payout details and receipts can&apos;t be loaded. Run migration 0024 in Supabase.
                </div>
            )}
            <CttApplicationsTable rows={rows} />
        </>
    );
}
