export const metadata = { title: "Privacy Policy — Columbia Quant Group" };

export default function PrivacyPolicyPage() {
    return (
        <div className="min-h-screen bg-white">
            <section className="bg-navy relative overflow-hidden py-14 sm:py-16">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
                    <span className="tag tag-sky mb-2 block w-fit">Legal</span>
                    <div className="chevron chevron-sky mb-4">Privacy Policy</div>
                    <p className="text-[#C3D2EA] text-[1.05rem] max-w-xl">
                        What we collect through the CQG and CTT portals, who can see it, and how to have it
                        deleted.
                    </p>
                </div>
            </section>

            <section className="py-16 sm:py-20">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" style={{ maxWidth: "760px" }}>
                    <div className="prose-cqg flex flex-col gap-8 text-ink-soft text-[0.98rem] leading-relaxed">
                        <div>
                            <h2 className="font-display font-bold text-xl text-navy mb-2">What we collect</h2>
                            <p>
                                Creating a CQG account (columbia.edu / barnard.edu students) or a CTT account
                                (other .edu students) collects your name, school email, school/program, class year,
                                and major or field of study. A resume (PDF, up to 4MB) is required to complete
                                account creation.
                                Applying for Internal Membership, CTT, or a firm event creates an application
                                record tied to your account. If you attend an event we track, admins record whether
                                you attended.
                            </p>
                            <p className="mt-3">
                                If you&apos;re accepted to compete in CTT, we also collect your legal name, phone
                                number, mailing address and, if you choose to give them, your Zelle or Venmo
                                details, so we can send prize money and reimbursements. Competitors who asked for
                                travel help can upload travel and lodging receipts with their amounts.
                            </p>
                            <p className="mt-3">
                                Internal members, senior advisors and admins can save payment details on their profile
                                (Venmo, Zelle or a mailing address) and send reimbursement requests with a receipt.
                            </p>
                        </div>

                        <div>
                            <h2 className="font-display font-bold text-xl text-navy mb-2">Who can see it</h2>
                            <p>
                                CQG administrators have full access to account information and resumes for review
                                and event/application management purposes — with one exception: nobody, including
                                administrators, can ever see your password. Passwords are stored by our
                                authentication provider in a form even we can&apos;t read, and are never exposed to
                                any part of the site or its admin tools.
                            </p>
                            <p className="mt-3">
                                Internal members&apos; payment details and reimbursement requests are shown on the site only
                                to you and to whoever manages the CQG bank account, not to other administrators.
                            </p>
                        </div>

                        <div>
                            <h2 className="font-display font-bold text-xl text-navy mb-2">How long we keep it</h2>
                            <p>
                                Your information is retained for as long as your account is active. You can request
                                deletion of your account and associated data at any time from your account
                                settings, or by emailing us; administrators can also delete accounts on request.
                                Deleting an account removes your profile, resume, application history, and any payout
                                or payment details, reimbursement requests and receipts.
                            </p>
                        </div>

                        <div>
                            <h2 className="font-display font-bold text-xl text-navy mb-2">Email</h2>
                            <p>
                                We use your email to verify your account, notify you about application decisions,
                                and send occasional updates relevant to programs you&apos;re part of (e.g. General
                                Body announcements, event logistics). We don&apos;t sell or share your email with
                                outside parties.
                            </p>
                        </div>

                        <div>
                            <h2 className="font-display font-bold text-xl text-navy mb-2">Questions</h2>
                            <p>
                                Reach out any time at{" "}
                                <a href="mailto:columbia.quant.group@gmail.com" className="text-sky-deep font-semibold">
                                    columbia.quant.group@gmail.com
                                </a>.
                            </p>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
}
