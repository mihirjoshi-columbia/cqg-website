import PayoutDetails from "./PayoutDetails";
import PayoutInfoForm from "./PayoutInfoForm";
import ReceiptUpload from "./ReceiptUpload";
import { canUploadReceipts, type CttPayout } from "@/lib/ctt-payout";

// Shown instead of the dashboard until an accepted competitor has given us their details.
export function CttPayoutGate({ accent }: { accent: "pink" | "sky" }) {
    return (
        <div className="event-card" style={{ maxWidth: 560 }}>
            <div className="event-card-body">
                <span className="tag tag-lime w-fit">Action needed</span>
                <p className="text-ink-soft text-sm">
                    You&apos;re competing in CTT! Before you continue to your dashboard, tell us how to reach you so we can
                    send prize money and reimbursements. Only CQG admins can see these details.
                </p>
                <PayoutInfoForm info={null} accent={accent} />
            </div>
        </div>
    );
}

// On the dashboard once the details are in: view and edit them, and upload receipts if eligible.
export default function CttPayoutSection({ payout, accent }: { payout: CttPayout; accent: "pink" | "sky" }) {
    if (!payout.info) return null;

    return (
        <>
            <section>
                <h2 className="eyebrow mb-3 block">Prize &amp; reimbursement details</h2>
                <div className="event-card">
                    <div className="event-card-body">
                        <PayoutDetails key={payout.info.updated_at} info={payout.info} accent={accent} />
                    </div>
                </div>
            </section>

            {canUploadReceipts(payout.application) && (
                <section>
                    <h2 className="eyebrow mb-3 block">Travel &amp; lodging receipts</h2>
                    <div className="event-card">
                        <div className="event-card-body">
                            <ReceiptUpload receipts={payout.receipts} accent={accent} />
                        </div>
                    </div>
                </section>
            )}
        </>
    );
}
