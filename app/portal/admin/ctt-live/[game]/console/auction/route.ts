import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { callRpc } from "@/lib/supabase/helpers";
import type { CttLiveAuction, CttLiveRun } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";

const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

const OPS = ["start", "status", "pause", "resume", "extend", "finish"] as const;
type Op = (typeof OPS)[number];

const ERRORS: Record<string, string> = {
    another_open: "Another auction is open on the website. End it on the Auctions tab first.",
    not_draft: "That auction has already been run.",
    not_open: "That auction isn't open on the website.",
    no_timer: "That auction has no countdown on the website. Close it on the Auctions tab.",
    bad_seconds: "That's not a usable number of seconds.",
};

// Lets the game's host console (served from ../route.ts, same origin, admin session) run the auction
// linked to one of its cues: { op, key, seconds? } where key is the auction's board_key in the
// current run. "start" opens the draft on a countdown; "status" (polled every second while bidding)
// also closes and sends the results once the countdown has run out. The Auctions tab can pause, extend
// or end the same auction at any time; the console just reports what the database says.
export async function POST(request: Request, { params }: { params: Promise<{ game: string }> }) {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return reply(403, { ok: false, error: "Wrong origin." });
    if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { ok: false, error: "Send JSON." });

    const { admin } = await requireAdmin();
    let body: Record<string, unknown>;
    try {
        body = JSON.parse((await request.text()).slice(0, 4000)) as Record<string, unknown>;
    } catch {
        return reply(400, { ok: false, error: "That isn't valid JSON." });
    }
    const op = String(body.op ?? "") as Op;
    const key = typeof body.key === "string" ? body.key.slice(0, 60) : "";
    if (!OPS.includes(op) || !key) return reply(400, { ok: false, error: "Send an op and an auction key." });
    const seconds = body.seconds === undefined || body.seconds === null ? null : Number(body.seconds);

    const { game: slug } = await params;
    const { data: game } = await admin.from("ctt_live_games").select("id").eq("slug", slug).maybeSingle();
    if (!game) return reply(404, { ok: false, error: "Game not found." });
    const { data: run } = await admin
        .from("ctt_live_runs")
        .select("*")
        .eq("game_id", (game as { id: string }).id)
        .eq("status", "current")
        .maybeSingle()
        .overrideTypes<CttLiveRun, { merge: false }>();
    if (!run) return reply(409, { ok: false, error: "No run in progress on the website." });

    await callRpc(admin, "ctt_live_finish_due", { p_run_id: run.id });

    // The auction for this cue: the one already started (most recent), else its draft.
    const { data: rows } = await admin
        .from("ctt_live_auctions")
        .select("*")
        .eq("run_id", run.id)
        .eq("board_key", key)
        .order("created_at")
        .overrideTypes<CttLiveAuction[], { merge: false }>();
    const all = rows ?? [];
    const started = all.filter((a) => a.status !== "draft").sort((x, y) => (y.opened_at ?? "").localeCompare(x.opened_at ?? ""))[0];
    let auction = started ?? all.find((a) => a.status === "draft") ?? null;
    if (!auction)
        return reply(404, {
            ok: false,
            error: `No auction for this cue in run "${run.name}". On the Auctions tab, use "Add default auctions" (or link a draft to this dashboard row).`,
        });

    let finishStatus: string | null = null;
    if (op !== "status" && !(op === "start" && started)) {
        const { data, error } = await callRpc(admin, "ctt_live_auction_clock", {
            p_auction_id: auction.id,
            p_action: op,
            p_seconds: Number.isFinite(seconds) ? seconds : null,
        });
        if (error) {
            const code = error.message.split(":")[0];
            if (!ERRORS[code]) console.error("[ctt-live] console auction:", error);
            return reply(409, { ok: false, error: ERRORS[code] ?? "Something went wrong on the website. Use the Auctions tab." });
        }
        finishStatus = (data as { status?: string } | null)?.status ?? null;
        const { data: fresh } = await admin.from("ctt_live_auctions").select("*").eq("id", auction.id).single().overrideTypes<CttLiveAuction, { merge: false }>();
        if (fresh) auction = fresh;
    }

    const [{ count: bids }, { count: teams }] = await Promise.all([
        admin.from("ctt_live_bids").select("id", { count: "exact", head: true }).eq("auction_id", auction.id),
        admin.from("ctt_live_teams").select("id", { count: "exact", head: true }).eq("run_id", run.id).not("activated_at", "is", null),
    ]);
    const ms = (t: string | null) => (t ? new Date(t).getTime() : null);
    return reply(200, {
        ok: true,
        serverNow: Date.now(),
        runName: run.name,
        auction: {
            id: auction.id,
            title: auction.title,
            status: auction.status,
            closesAt: ms(auction.closes_at),
            pausedMs: auction.paused_remaining_ms,
            autoPublish: auction.auto_publish,
            needsMessages: finishStatus === "needs_messages" || (auction.status === "closed" && auction.auto_publish),
            bids: bids ?? 0,
            teams: teams ?? 0,
        },
    });
}
