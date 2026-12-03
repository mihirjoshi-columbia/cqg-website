import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { cttLiveUserId } from "@/lib/ctt-live/session";
import { loadCompetitorView } from "@/lib/ctt-live/server";

export const dynamic = "force-dynamic";

// Polled every ~1s by /ctt/live/<game>. Unless the caller's team is activated in the game's current
// run, the answer is only {visible:false}. ?board=<version> = the dashboard version the page already
// has, so an unchanged dashboard isn't sent again.
export async function GET(req: Request, { params }: { params: Promise<{ game: string }> }) {
    const { game } = await params;
    const raw = new URL(req.url).searchParams.get("board");
    const since = raw && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
    const userId = await cttLiveUserId();
    const view = userId ? await loadCompetitorView(createServiceRoleClient(), userId, game, since) : { visible: false as const };
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
}
