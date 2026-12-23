import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { hasVisibleGame } from "@/lib/ctt-live/server";
import { logoutAction } from "./actions";
import ProfileForm from "./ProfileForm";
import ResumeUpload from "./ResumeUpload";
import MembershipCard from "./MembershipCard";
import CttCard from "./CttCard";
import DangerZone from "./DangerZone";
import GameCard from "./GameCard";
import DistributionDeskCard from "./DistributionDeskCard";
import CpCard from "./CpCard";
import PromotedEventCards from "./PromotedEventCards";
import CttPayoutSection, { CttPayoutGate } from "@/components/ctt/CttPayoutSection";
import { canUploadReceipts, loadCttPayout, payoutDeadlineLabel, payoutFormOpen } from "@/lib/ctt-payout";
import { isTestAccount } from "@/lib/test-accounts";
import type { CqgProfile } from "@/lib/supabase/types";

export const metadata = { title: "Dashboard — CQG Portal" };

const TIER_LABEL: Record<string, string> = {
    general_body: "General Body",
    member: "Internal Member",
    senior_advisor: "Senior Advisor",
    admin: "Admin",
};

const TIER_TAG_CLASS: Record<string, string> = {
    general_body: "tag-outline",
    member: "tag-lime",
    senior_advisor: "tag-sky",
    admin: "tag-pink",
};

export default async function DashboardPage() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        redirect("/portal/login");
    }

    const { data: profile } = await supabase
        .from("cqg_profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<CqgProfile, { merge: false }>();

    if (!profile) {
        redirect("/portal/login");
    }

    if (!profile.resume_path) {
        redirect("/portal/complete-profile");
    }

    // Accepted CTT competitors give their payout details before they see the rest.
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
                        <span className="eyebrow text-sky-deep mb-2 block">CQG Portal</span>
                        <h1 className="font-display font-extrabold text-2xl text-navy">
                            Welcome, {profile.name.split(" ")[0]}
                        </h1>
                    </div>
                    <div className="flex items-center gap-3">
                        {liveButton}
                        {profile.tier === "admin" && (
                            <a href="/portal/admin" className="btn-cqg btn-outline-navy btn-sm">
                                Admin dashboard
                            </a>
                        )}
                        <form action={logoutAction}>
                            <button type="submit" className="btn-cqg btn-outline-navy btn-sm">Log out</button>
                        </form>
                    </div>
                </div>
                <CttPayoutGate accent="sky" travelReceipts={canUploadReceipts(payout.application)} deadline={payoutDeadlineLabel(payout)} />
            </div>
        );
    }

    return (
        <div className="portal-shell">
            <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
                <div>
                    <span className="eyebrow text-sky-deep mb-2 block">CQG Portal</span>
                    <h1 className="font-display font-extrabold text-2xl text-navy">
                        Welcome, {profile.name.split(" ")[0]}
                    </h1>
                </div>
                <div className="flex items-center gap-3">
                    {liveButton}
                    <span className={`tag ${TIER_TAG_CLASS[profile.tier]}`}>{TIER_LABEL[profile.tier]}</span>
                    <a href="/portal/events" className="btn-cqg btn-outline-navy btn-sm">
                        Events
                    </a>
                    {(profile.tier === "member" || profile.tier === "admin") && (
                        <a href="/portal/game" className="btn-cqg btn-outline-navy btn-sm">
                            Make the Market
                        </a>
                    )}
                    {profile.tier === "admin" && (
                        <a href="/portal/admin" className="btn-cqg btn-outline-navy btn-sm">
                            Admin dashboard
                        </a>
                    )}
                    <form action={logoutAction}>
                        <button type="submit" className="btn-cqg btn-outline-navy btn-sm">Log out</button>
                    </form>
                </div>
            </div>

            <div className="flex flex-col gap-10" style={{ maxWidth: 560 }}>
                <PromotedEventCards userId={user.id} />

                {payout && <CttPayoutSection payout={payout} accent="sky" />}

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
                    <h2 className="eyebrow mb-3 block">Internal Membership</h2>
                    <MembershipCard profile={profile} />
                </section>

                {(profile.tier === "member" || profile.tier === "admin") && (
                    <section>
                        <h2 className="eyebrow mb-3 block">Make the Market</h2>
                        <GameCard profile={profile} />
                        <DistributionDeskCard profile={profile} />
                    </section>
                )}

                {(profile.tier === "member" || profile.tier === "admin") && (
                    <section>
                        <h2 className="eyebrow mb-3 block">Competitive Programming</h2>
                        <CpCard profile={profile} />
                    </section>
                )}

                <section>
                    <h2 className="eyebrow mb-3 block">CTT</h2>
                    <CttCard profile={profile} />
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
