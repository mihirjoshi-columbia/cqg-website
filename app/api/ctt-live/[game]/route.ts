import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { cttLiveUserId } from "@/lib/ctt-live/session";
import { loadCompetitorView } from "@/lib/ctt-live/server";

export const dynamic = "force-dynamic";

// Polled every ~2s by /ctt/live/<game>. Unless the caller's team is activated in the game's current
// run, the answer is only {visible:false}.
export async function GET(_req: Request, { params }: { params: Promise<{ game: string }> }) {
    const { game } = await params;
    const userId = await cttLiveUserId();
    const view = userId ? await loadCompetitorView(createServiceRoleClient(), userId, game) : { visible: false as const };
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
}
