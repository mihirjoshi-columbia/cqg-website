import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasBankRole } from "@/lib/bank-role";
import { formatCents } from "@/lib/ctt-payout";
import { canRequestReimbursement, formatRequestDate, reimbursementStatus } from "@/lib/reimbursements";
import RequestForm from "./RequestForm";
import ReceiptButton from "./ReceiptButton";
import type { CqgReimbursement, CqgTier } from "@/lib/supabase/types";

export const metadata = { title: "Reimbursements — CQG Portal" };

export default async function ReimbursementsPage() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");

    const { data: profile } = await supabase
        .from("cqg_profiles")
        .select("resume_path,tier")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<{ resume_path: string | null; tier: CqgTier }, { merge: false }>();
    if (!profile?.resume_path) redirect("/portal/complete-profile");

    const [bankRole, requestResult, paymentResult] = await Promise.all([
        hasBankRole(supabase, user.id),
        supabase
            .from("cqg_reimbursements")
            .select("*")
            .eq("profile_id", user.id)
            .order("submitted_at", { ascending: false })
            .overrideTypes<CqgReimbursement[], { merge: false }>(),
        supabase.from("cqg_payment_details").select("profile_id").eq("profile_id", user.id).maybeSingle(),
    ]);
    if (requestResult.error) console.error("[reimbursements] own requests lookup failed:", requestResult.error);
    const requests = requestResult.data ?? [];
    const eligible = canRequestReimbursement(profile.tier);
    // Someone who is no longer a member can still follow requests they already made.
    if (!eligible && !requests.length) redirect("/portal/dashboard");

    return (
        <div className="portal-shell">
            <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
                <div>
                    <span className="eyebrow text-sky-deep mb-2 block">CQG Portal</span>
                    <h1 className="font-display font-extrabold text-2xl text-navy">Reimbursements</h1>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                    {bankRole && (
                        <Link href="/portal/reimbursements/review" className="btn-cqg btn-lime btn-sm">
                            Review requests
                        </Link>
                    )}
                    <Link href="/portal/dashboard" className="btn-cqg btn-outline-navy btn-sm">
                        Back to my dashboard
                    </Link>
                </div>
            </div>

            <div className="flex flex-col gap-10" style={{ maxWidth: 560 }}>
                {eligible && (
                    <section>
                        <h2 className="eyebrow mb-3 block">New request</h2>
                        <div className="event-card">
                            <div className="event-card-body">
                                {!paymentResult.data && !paymentResult.error && (
                                    <p className="text-ink-soft text-sm">
                                        You haven&apos;t told us how to pay you back yet.{" "}
                                        <Link
                                            href="/portal/dashboard#payment-details"
                                            className="text-pink-deep font-semibold underline underline-offset-2"
                                        >
                                            Add payment details to your profile
                                        </Link>
                                    </p>
                                )}
                                <RequestForm />
                            </div>
                        </div>
                    </section>
                )}

                <section>
                    <h2 className="eyebrow mb-3 block">Your requests</h2>
                    {requestResult.error ? (
                        <div className="form-banner form-banner-error" role="alert">
                            We couldn&apos;t load your requests. Please reload the page.
                        </div>
                    ) : requests.length === 0 ? (
                        <p className="text-ink-faint text-sm">You haven&apos;t submitted any requests yet.</p>
                    ) : (
                        <div className="flex flex-col gap-4">
                            {requests.map((r) => {
                                const status = reimbursementStatus(r.status);
                                return (
                                    <div key={r.id} className="event-card">
                                        <div className="event-card-body">
                                            <div className="flex items-center justify-between gap-3">
                                                <span className="font-display font-bold text-lg text-navy">
                                                    {formatCents(r.amount_cents)}
                                                </span>
                                                <span className={`tag ${status.tag}`}>{status.label}</span>
                                            </div>
                                            <p className="text-ink text-sm break-words">{r.purpose}</p>
                                            <p className="field-hint">Submitted {formatRequestDate(r.submitted_at)}</p>
                                            {r.status_note && (
                                                <p className="text-ink-soft text-sm whitespace-pre-line break-words">
                                                    <strong>Note from CQG:</strong> {r.status_note}
                                                </p>
                                            )}
                                            <ReceiptButton id={r.id} />
                                            {r.status === "needs_info" && (
                                                <div className="border-t border-line pt-4">
                                                    <RequestForm request={r} />
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
