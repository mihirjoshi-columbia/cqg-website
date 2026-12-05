import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { callRpc } from "@/lib/supabase/helpers";
import { cttLiveUserId } from "@/lib/ctt-live/session";
import { loadCompetitorView } from "@/lib/ctt-live/server";
import type { ActionResult } from "@/lib/ctt-live/types";

export const dynamic = "force-dynamic";

const reply = (result: ActionResult, status = 200) => NextResponse.json(result, { status, headers: { "Cache-Control": "no-store" } });

// A team's sealed bid. ctt_live_submit_bid does every check under a lock: the bidder's team is
// activated in the auction's current run, bidding is open, the amount is in range, and the team
// hasn't bid yet (the first bid is final).
export async function POST(req: Request, { params }: { params: Promise<{ game: string }> }) {
    const { game } = await params;
    const userId = await cttLiveUserId();
    if (!userId) return reply({ ok: false, error: "Not found." }, 404);

    let body: { auctionId?: unknown; amount?: unknown };
    try {
        body = await req.json();
    } catch {
        return reply({ ok: false, error: "Bad request." }, 400);
    }
    const auctionId = typeof body.auctionId === "string" ? body.auctionId : "";
    const amount = Number(body.amount);
    if (!auctionId || !Number.isInteger(amount)) return reply({ ok: false, error: "Enter a whole number." }, 400);

    const admin = createServiceRoleClient();
    const { error } = await callRpc(admin, "ctt_live_submit_bid", { p_auction_id: auctionId, p_user_id: userId, p_amount: amount });
    if (!error) return reply({ ok: true });

    const code = error.message.split(":")[0];
    if (code === "not_found") return reply({ ok: false, error: "Not found." }, 404);
    if (code === "closed") return reply({ ok: false, error: "Bidding has closed for this auction." }, 409);
    if (code === "paused") return reply({ ok: false, error: "Bidding is paused. Submit again when it resumes." }, 409);
    if (code === "already_bid" || code === "out_of_range") {
        const view = await loadCompetitorView(admin, userId, game);
        const current = view.visible && view.current?.id === auctionId ? view.current : null;
        if (code === "already_bid" && current?.bid) {
            return reply({ ok: false, error: `Your team already bid ${current.bid.amount} (submitted by ${current.bid.byName}).` }, 409);
        }
        if (code === "out_of_range" && current) {
            const range = current.maxBid >= 100_000 ? `a whole number of at least ${current.minBid}` : `a whole number from ${current.minBid} to ${current.maxBid}`;
            return reply({ ok: false, error: `Bids must be ${range}.` }, 400);
        }
        return reply({ ok: false, error: code === "already_bid" ? "Your team has already bid." : "That bid is out of range." }, 409);
    }
    console.error("[ctt-live] bid failed:", error);
    return reply({ ok: false, error: "Couldn't submit the bid. Try again." }, 500);
}
