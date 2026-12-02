import { notFound } from "next/navigation";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { cttLiveViewer } from "@/lib/ctt-live/session";
import { loadHub } from "@/lib/ctt-live/server";
import SignedOut from "./SignedOut";
import CompetitorHub from "./CompetitorHub";

export const dynamic = "force-dynamic";
export const metadata = { title: "CTT Live" };

// The CTT Live hub: a tile for each game this person can open. Anyone whose team isn't activated
// gets the site's ordinary 404, so nothing about the games reaches their browser.
export default async function Page() {
    const viewer = await cttLiveViewer();
    if (!viewer) return <SignedOut next="/ctt/live" />;
    const games = await loadHub(createServiceRoleClient(), viewer.id);
    if (!games.length) notFound();
    return <CompetitorHub initial={games} firstName={viewer.name.split(" ")[0]} />;
}
