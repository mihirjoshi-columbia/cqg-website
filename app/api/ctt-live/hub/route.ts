import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { cttLiveUserId } from "@/lib/ctt-live/session";
import { loadHub } from "@/lib/ctt-live/server";

export const dynamic = "force-dynamic";

// The games this person can open. Signed out or on no activated team: an empty list, nothing else.
export async function GET() {
    const userId = await cttLiveUserId();
    if (!userId) return NextResponse.json({ games: [] }, { headers: { "Cache-Control": "no-store" } });
    const games = await loadHub(createServiceRoleClient(), userId);
    return NextResponse.json({ games }, { headers: { "Cache-Control": "no-store" } });
}
