import Link from "next/link";
import { requireBankRole } from "@/lib/bank-role";
import { fetchAllPages } from "@/lib/supabase/helpers";
import { formatCents } from "@/lib/ctt-payout";
import { formatRequestDate, paymentRows, reimbursementStatus } from "@/lib/reimbursements";
import ReceiptButton from "../ReceiptButton";
import ReviewNotice from "./ReviewNotice";
import StatusForm from "./StatusForm";
import type { CqgPaymentDetails, CqgReimbursement, ReimbursementStatus } from "@/lib/supabase/types";

export const metadata = { title: "Review reimbursements — CQG Portal" };

const VIEWS: { key: string; label: string; statuses: ReimbursementStatus[] }[] = [
    { key: "open", label: "Open", statuses: ["submitted", "needs_info"] },
    { key: "paid", label: "Paid", statuses: ["paid"] },
    { key: "declined", label: "Declined", statuses: ["declined"] },
];

export default async function ReviewReimbursementsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
    const { admin } = await requireBankRole();
    const { view: viewKey } = await searchParams;
    const view = VIEWS.find((v) => v.key === viewKey) ?? VIEWS[0];

    const all = await fetchAllPages<CqgReimbursement>((from, to) =>
        admin
            .from("cqg_reimbursements")
            .select("*")
            .order("submitted_at", { ascending: true })
            .order("id")
            .range(from, to)
            .overrideTypes<CqgReimbursement[], { merge: false }>()
    );
    const inView = (v: (typeof VIEWS)[number]) => all.filter((r) => v.statuses.includes(r.status));
    // Open requests oldest first, so nobody is left waiting; finished ones newest first.
    const requests = view.key === "open" ? inView(view) : inView(view).reverse();
    const total = requests.reduce((sum, r) => sum + r.amount_cents, 0);

    const profileIds = [...new Set(requests.map((r) => r.profile_id))];
    const people = new Map<string, { name: string; email: string }>();
    const payments = new Map<string, CqgPaymentDetails>();
    for (let i = 0; i < profileIds.length; i += 100) {
        const ids = profileIds.slice(i, i + 100);
        const [profileResult, paymentResult] = await Promise.all([
            admin
                .from("cqg_profiles")
                .select("id,name,email")
                .in("id", ids)
                .overrideTypes<{ id: string; name: string; email: string }[], { merge: false }>(),
            admin
                .from("cqg_payment_details")
                .select("*")
                .in("profile_id", ids)
                .overrideTypes<CqgPaymentDetails[], { merge: false }>(),
        ]);
        // Fail loudly: "no payment details" must mean the member gave none.
        if (profileResult.error) throw profileResult.error;
        if (paymentResult.error) throw paymentResult.error;
        for (const p of profileResult.data) people.set(p.id, p);
        for (const p of paymentResult.data) payments.set(p.profile_id, p);
    }

    return (
        <ReviewNotice>
            <div className="portal-shell">
                <div className="flex items-center justify-between mb-6 flex-wrap gap-4">
                    <div>
                        <span className="eyebrow text-pink-deep mb-2 block">CQG Bank Account</span>
                        <h1 className="font-display font-extrabold text-2xl text-navy">Review reimbursements</h1>
                    </div>
                    <Link href="/portal/dashboard" className="btn-cqg btn-outline-navy btn-sm">
                        Back to my dashboard
                    </Link>
                </div>

                <nav className="portal-tabs">
                    {VIEWS.map((v) => (
                        <Link
                            key={v.key}
                            href={`/portal/reimbursements/review?view=${v.key}`}
                            className={`portal-tab ${v.key === view.key ? "active" : ""}`}
                        >
                            {v.label} ({inView(v).length})
                        </Link>
                    ))}
                </nav>

                {requests.length === 0 ? (
                    <p className="text-ink-faint text-sm">No {view.label.toLowerCase()} requests.</p>
                ) : (
                    <div className="flex flex-col gap-4" style={{ maxWidth: 860 }}>
                        <p className="text-ink-soft text-sm">Total: {formatCents(total)}</p>
                        {requests.map((r) => {
                            const person = people.get(r.profile_id);
                            const status = reimbursementStatus(r.status);
                            const rows = paymentRows(payments.get(r.profile_id) ?? null);
                            // Edited by the member since you last set the status.
                            const answered =
                                r.status === "needs_info" &&
                                r.member_updated_at !== null &&
                                (r.status_changed_at === null || r.member_updated_at > r.status_changed_at);
                            return (
                                <div key={r.id} className="event-card">
                                    <div className="event-card-body">
                                        <div className="grid gap-6 md:grid-cols-2">
                                            <div className="flex flex-col gap-3 min-w-0">
                                                <div className="flex items-center gap-3 flex-wrap">
                                                    <span className="font-display font-bold text-lg text-navy">
                                                        {formatCents(r.amount_cents)}
                                                    </span>
                                                    <span className={`tag ${status.tag}`}>{status.label}</span>
                                                    {answered && <span className="tag tag-sky">Updated by member</span>}
                                                </div>
                                                <p className="text-ink text-sm break-words">{r.purpose}</p>
                                                <div>
                                                    <p className="text-sm font-semibold text-navy">{person?.name}</p>
                                                    <p className="field-hint break-words">{person?.email}</p>
                                                    <p className="field-hint">Submitted {formatRequestDate(r.submitted_at)}</p>
                                                </div>
                                                {rows.length ? (
                                                    <dl className="flex flex-col gap-2">
                                                        {rows.map(([label, value]) => (
                                                            <div key={label}>
                                                                <dt className="field-label">{label}</dt>
                                                                <dd className="text-ink text-sm whitespace-pre-line break-words">{value}</dd>
                                                            </div>
                                                        ))}
                                                    </dl>
                                                ) : (
                                                    <p className="text-ink-soft text-sm">No payment details on their profile.</p>
                                                )}
                                                <ReceiptButton id={r.id} />
                                            </div>
                                            <StatusForm
                                                id={r.id}
                                                label={`${person?.name ?? "Request"}, ${formatCents(r.amount_cents)}`}
                                                status={r.status}
                                                note={r.status_note}
                                                updatedAt={r.updated_at}
                                            />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </ReviewNotice>
    );
}
