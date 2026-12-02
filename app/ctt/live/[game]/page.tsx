import { notFound } from "next/navigation";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { cttLiveViewer } from "@/lib/ctt-live/session";
import { loadCompetitorView } from "@/lib/ctt-live/server";
import SignedOut from "../SignedOut";
import CompetitorLive from "../CompetitorLive";

export const dynamic = "force-dynamic";
export const metadata = { title: "CTT Live" };

// e.g. /ctt/live/<game-slug>. The site's ordinary 404 unless the viewer's team in this game's
// current run is activated.
export default async function Page({ params }: { params: Promise<{ game: string }> }) {
    const { game } = await params;
    const viewer = await cttLiveViewer();
    if (!viewer) return <SignedOut next={`/ctt/live/${game}`} />;
    const view = await loadCompetitorView(createServiceRoleClient(), viewer.id, game);
    if (!view.visible) notFound();
    return <CompetitorLive slug={game} initial={view} meId={viewer.id} />;
}
