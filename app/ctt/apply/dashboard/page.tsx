import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "./actions";
import ProfileForm from "./ProfileForm";
import ResumeUpload from "./ResumeUpload";
import ApplicationCard from "./ApplicationCard";
import DangerZone from "./DangerZone";
import CttPayoutSection, { CttPayoutGate } from "@/components/ctt/CttPayoutSection";
import { canUploadReceipts, loadCttPayout, payoutDeadlineLabel, payoutFormOpen } from "@/lib/ctt-payout";
import { isTestAccount } from "@/lib/test-accounts";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { hasVisibleGame } from "@/lib/ctt-live/server";
import type { CttProfile } from "@/lib/supabase/types";

export const metadata = { title: "Dashboard — CTT" };

export default async function DashboardPage() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        redirect("/ctt/apply/login");
    }

    const { data: profile } = await supabase
        .from("ctt_profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<CttProfile, { merge: false }>();

    if (!profile) {
        redirect("/ctt/apply/login");
    }

    if (!profile.resume_path) {
        redirect("/ctt/apply/complete-profile");
    }

    // Accepted competitors give their payout details before they see the rest.
    const [payout, live] = await Promise.all([loadCttPayout(supabase, user.id), hasVisibleGame(createServiceRoleClient(), user.id)]);
    // Only shown once the person's team in a CTT Live game is activated.
    const liveButton = live ? (
        <Link href="/ctt/live" className="btn-cqg btn-pink btn-sm">
            CTT Live
        </Link>
    ) : null;
    if (payout && !payout.info && payoutFormOpen(payout)) {
        return (
            <div className="portal-shell">
                <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
                    <div>
                        <span className="eyebrow text-pink-deep mb-2 block">CTT</span>
                        <h1 className="font-display font-extrabold text-2xl text-navy">
                            Welcome, {profile.name.split(" ")[0]}
                        </h1>
                    </div>
                    <div className="flex items-center gap-3">
                        {liveButton}
                        <form action={logoutAction}>
                            <button type="submit" className="btn-cqg btn-outline-navy btn-sm">Log out</button>
                        </form>
                    </div>
                </div>
                <CttPayoutGate accent="pink" travelReceipts={canUploadReceipts(payout.application)} deadline={payoutDeadlineLabel(payout)} />
            </div>
        );
    }

    return (
        <div className="portal-shell">
            <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
                <div>
                    <span className="eyebrow text-pink-deep mb-2 block">CTT</span>
                    <h1 className="font-display font-extrabold text-2xl text-navy">
                        Welcome, {profile.name.split(" ")[0]}
                    </h1>
                </div>
                <div className="flex items-center gap-3">
                    {liveButton}
                    <form action={logoutAction}>
                        <button type="submit" className="btn-cqg btn-outline-navy btn-sm">Log out</button>
                    </form>
                </div>
            </div>

            <div className="flex flex-col gap-10" style={{ maxWidth: 560 }}>
                {payout && <CttPayoutSection payout={payout} accent="pink" />}

                <section>
                    <h2 className="eyebrow mb-3 block">Your profile</h2>
                    <div className="event-card">
                        <div className="event-card-body">
                            <p className="text-ink-faint text-xs -mt-1">{profile.email}</p>
                            <ProfileForm profile={profile} />
                        </div>
                    </div>
                </section>

                <section>
                    <h2 className="eyebrow mb-3 block">Resume</h2>
                    <div className="event-card">
                        <div className="event-card-body">
                            <ResumeUpload hasResume={Boolean(profile.resume_path)} />
                        </div>
                    </div>
                </section>

                <section>
                    <h2 className="eyebrow mb-3 block">CTT application</h2>
                    <ApplicationCard profile={profile} />
                </section>

                <section>
                    <h2 className="eyebrow mb-3 block">Account</h2>
                    {isTestAccount(user.email) ? (
                        <p className="text-ink-faint text-sm">
                            This is a permanent test account, so it can&apos;t be deleted.
                        </p>
                    ) : (
                        <DangerZone />
                    )}
                </section>
            </div>
        </div>
    );
}
