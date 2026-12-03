import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { parseBoardPush } from "@/lib/ctt-live/board";
import type { CttLiveAuction, CttLiveRun } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";

const MAX_BODY = 256_000;
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Called by the game's host console (served from ../route.ts) to publish the competitors' dashboard
// for the game's current run, and to copy each auction's rank messages into its linked draft.
// Admins only. A JSON body from this site's own pages only: a cross-site form can't send JSON, and the
// Origin check rejects other sites' scripts.
export async function POST(request: Request, { params }: { params: Promise<{ game: string }> }) {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return reply(403, { ok: false, error: "Wrong origin." });
    if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { ok: false, error: "Send JSON." });

    const { admin, profile } = await requireAdmin();
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(413, { ok: false, error: "That dashboard is too large." });
    let json: unknown;
    try {
        json = JSON.parse(raw);
    } catch {
        return reply(400, { ok: false, error: "That isn't valid JSON." });
    }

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
    if (!run) return reply(409, { ok: false, error: "No run in progress. Start one on the game's admin page." });

    const now = Date.now();
    const parsed = parseBoardPush(json, now);
    if (typeof parsed === "string") return reply(400, { ok: false, error: parsed });

    const { error } = await admin
        .from("ctt_live_boards")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .upsert({ run_id: run.id, board: parsed.board, updated_at: new Date(now).toISOString(), updated_by: profile.id } as any, { onConflict: "run_id" });
    if (error) {
        console.error("[ctt-live] board upsert:", error);
        return reply(500, { ok: false, error: "Couldn't save the dashboard." });
    }

    // Award messages go only into drafts whose winner count matches, so nothing already open,
    // closed or sent changes, and a hand-edited auction with a different shape is left alone.
    let synced = 0;
    const skipped: string[] = [];
    if (parsed.auctions.length) {
        const { data: drafts } = await admin
            .from("ctt_live_auctions")
            .select("*")
            .eq("run_id", run.id)
            .eq("status", "draft")
            .in("board_key", parsed.auctions.map((a) => a.key))
            .overrideTypes<CttLiveAuction[], { merge: false }>();
        for (const d of drafts ?? []) {
            const messages = parsed.auctions.find((a) => a.key === d.board_key)?.messages;
            if (!messages) continue;
            if (messages.length !== d.winners) {
                skipped.push(d.title);
                continue;
            }
            const { error: e } = await admin
                .from("ctt_live_auctions")
                .update({ rank_messages: messages } as never)
                .eq("id", d.id)
                .eq("status", "draft");
            if (e) console.error("[ctt-live] draft messages:", e);
            else synced++;
        }
    }

    return reply(200, { ok: true, version: now, runName: run.name, syncedDrafts: synced, skippedDrafts: skipped });
}
