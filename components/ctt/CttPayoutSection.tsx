import PayoutDetails from "./PayoutDetails";
import PayoutInfoForm from "./PayoutInfoForm";
import ReceiptUpload from "./ReceiptUpload";
import {
    canUploadReceipts,
    payoutDeadlineLabel,
    payoutFormOpen,
    travelDeadlineLabel,
    travelUploadOpen,
    type CttPayout,
} from "@/lib/ctt-payout";

// Shown instead of the dashboard until an accepted competitor has given us their details. Only
// before the deadline: afterwards the form is closed and the dashboards open without it.
export function CttPayoutGate({
    accent,
    travelReceipts,
    deadline,
}: {
    accent: "pink" | "sky";
    travelReceipts: boolean;
    deadline: string;
}) {
    return (
        <div className="event-card" style={{ maxWidth: 560 }}>
            <div className="event-card-body">
                <span className="tag tag-lime w-fit">Action needed</span>
                <p className="text-ink-soft text-sm">
                    You&apos;re competing in CTT! Before you continue to your dashboard, tell us how to reach you so we can
                    send prize money and reimbursements. Only CQG admins can see these details.
                </p>
                <div className="form-banner form-banner-success" role="note">
                    <strong>Deadline: {deadline}.</strong>{" "}
                    {travelReceipts
                        ? "Payout details and travel receipts must be entered by then in order to be paid out."
                        : "Payout details must be entered by then in order to be paid out."}
                </div>
                <PayoutInfoForm info={null} accent={accent} />
            </div>
        </div>
    );
}

// On the dashboard once the details are in: view and edit them, and upload receipts if eligible.
export default function CttPayoutSection({ payout, accent }: { payout: CttPayout; accent: "pink" | "sky" }) {
    const open = payoutFormOpen(payout);

    // No details by the deadline: the dashboard opens without the form, and the form is closed.
    if (!payout.info) {
        if (open) return null;
        return (
            <section>
                <h2 className="eyebrow mb-3 block">Prize &amp; reimbursement details</h2>
                <div className="event-card">
                    <div className="event-card-body">
                        <div className="form-banner form-banner-error" role="note">
                            Payout details closed on {payoutDeadlineLabel(payout)}, and we don&apos;t have yours, so we
                            can&apos;t send prize money or reimbursements. Email us if you think this is a mistake.
                        </div>
                    </div>
                </div>
            </section>
        );
    }

    return (
        <>
            <section>
                <h2 className="eyebrow mb-3 block">Prize &amp; reimbursement details</h2>
                <div className="event-card">
                    <div className="event-card-body">
                        <PayoutDetails
                            key={payout.info.updated_at}
                            info={payout.info}
                            accent={accent}
                            editable={open}
                            deadline={payoutDeadlineLabel(payout)}
                        />
                    </div>
                </div>
            </section>

            {canUploadReceipts(payout.application) && (
                <section>
                    <h2 className="eyebrow mb-3 block">Travel &amp; lodging receipts</h2>
                    <div className="event-card">
                        <div className="event-card-body">
                            <ReceiptUpload
                                receipts={payout.receipts}
                                accent={accent}
                                travelOpen={travelUploadOpen(payout)}
                                travelDeadline={travelDeadlineLabel(payout)}
                            />
                        </div>
                    </div>
                </section>
            )}
        </>
    );
}
