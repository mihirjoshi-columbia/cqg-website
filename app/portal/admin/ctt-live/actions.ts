"use server";

// Every CTT Live admin operation. One entry point (cttLiveAdminAction) so the client components can
// call act("name", payload). requireAdmin() runs first on every call: server actions are directly
// callable, so the UI hiding a button is never the check.

import type { PostgrestError } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin";
import { callRpc, insertRow, insertRows, updateRow } from "@/lib/supabase/helpers";
import type { CttLiveAuction, CttLiveRun, CttLiveTeam } from "@/lib/supabase/types";
import type { ActionResult, RunKind } from "@/lib/ctt-live/types";

type Ctx = Awaited<ReturnType<typeof requireAdmin>>;
type Payload = Record<string, unknown>;

const fail = (error: string): ActionResult => ({ ok: false, error });
const isUnique = (e: PostgrestError | null) => e?.code === "23505";
const str = (v: unknown) => (typeof v === "string" ? v : "");
const nowIso = () => new Date().toISOString();

function dbError(where: string, e: PostgrestError | null): ActionResult {
    console.error(`[ctt-live] ${where}:`, e);
    return fail("Something went wrong saving that. Refresh and try again.");
}

// ---------- Lookups ----------

async function currentRunOfGame(ctx: Ctx, gameId: string): Promise<CttLiveRun | null> {
    const { data } = await ctx.admin
        .from("ctt_live_runs")
        .select("*")
        .eq("game_id", gameId)
        .eq("status", "current")
        .maybeSingle()
        .overrideTypes<CttLiveRun, { merge: false }>();
    return data ?? null;
}

async function runById(ctx: Ctx, runId: string): Promise<CttLiveRun | null> {
    const { data } = await ctx.admin.from("ctt_live_runs").select("*").eq("id", runId).maybeSingle().overrideTypes<CttLiveRun, { merge: false }>();
    return data ?? null;
}

const ARCHIVED = "That belongs to an archived run, which is read-only.";

async function editableTeam(ctx: Ctx, teamId: string): Promise<CttLiveTeam | ActionResult> {
    const { data: team } = await ctx.admin.from("ctt_live_teams").select("*").eq("id", teamId).maybeSingle().overrideTypes<CttLiveTeam, { merge: false }>();
    if (!team) return fail("That team no longer exists.");
    if ((await runById(ctx, team.run_id))?.status !== "current") return fail(ARCHIVED);
    return team;
}

async function editableAuction(ctx: Ctx, id: string): Promise<CttLiveAuction | ActionResult> {
    const { data: a } = await ctx.admin.from("ctt_live_auctions").select("*").eq("id", id).maybeSingle().overrideTypes<CttLiveAuction, { merge: false }>();
    if (!a) return fail("That auction no longer exists.");
    if ((await runById(ctx, a.run_id))?.status !== "current") return fail(ARCHIVED);
    return a;
}

const isResult = (x: unknown): x is ActionResult => typeof x === "object" && x !== null && "ok" in x;

// ---------- Games ----------

// Adds a game (or other part of the tournament) to CTT Live. Its name lives only in the database.
// It has no run yet, so competitors can't see it until a run is started and teams are activated.
async function createGame(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const name = str(p.name).trim();
    const blurb = str(p.blurb).trim();
    if (!name) return fail("Give the game a name.");
    const slug = name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    if (!slug) return fail("Use some letters or numbers in the name.");
    const { count } = await ctx.admin.from("ctt_live_games").select("id", { count: "exact", head: true });
    const { error } = await insertRow(ctx.admin, "ctt_live_games", { slug, name, blurb, sort_order: (count ?? 0) + 1 });
    if (isUnique(error)) return fail(`There's already a game at /ctt/live/${slug}.`);
    if (error) return dbError("createGame", error);
    return { ok: true, note: `Added ${name}. Open it to start a run.` };
}

// ---------- Host console ----------

// The HTML page organizers run on the presenter laptop. It describes the game, so it's uploaded here
// and kept in the database rather than committed to this public repo.
const MAX_CONSOLE_CHARS = 4_000_000;

async function gameExists(ctx: Ctx, gameId: string): Promise<boolean> {
    if (!gameId) return false;
    const { count } = await ctx.admin.from("ctt_live_games").select("id", { count: "exact", head: true }).eq("id", gameId);
    return !!count;
}

async function uploadHostConsole(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const gameId = str(p.gameId);
    const html = str(p.html);
    const fileName = str(p.fileName).trim().slice(0, 200);
    if (!(await gameExists(ctx, gameId))) return fail("That game no longer exists.");
    if (!html.trim()) return fail("That file is empty.");
    if (html.length > MAX_CONSOLE_CHARS) return fail("That file is too large (4 MB at most).");
    if (!/<html[\s>]/i.test(html.slice(0, 5000))) return fail("That doesn't look like an HTML page.");
    const { error } = await ctx.admin
        .from("ctt_live_host_consoles")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .upsert({ game_id: gameId, html, file_name: fileName, updated_at: nowIso(), updated_by: ctx.profile.id } as any, { onConflict: "game_id" });
    if (error) return dbError("uploadHostConsole", error);
    return { ok: true, note: `Uploaded ${fileName || "the host console"}.` };
}

async function removeHostConsole(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const { error } = await ctx.admin.from("ctt_live_host_consoles").delete().eq("game_id", str(p.gameId));
    if (error) return dbError("removeHostConsole", error);
    return { ok: true, note: "Removed the host console." };
}

// ---------- Runs ----------

async function startRun(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const gameId = str(p.gameId);
    const name = str(p.name).trim();
    const kind = str(p.kind) as RunKind;
    const copyFrom = str(p.copyFrom);
    if (!name) return fail("Give the run a name.");
    if (kind !== "test" && kind !== "competition") return fail("Pick test or competition.");
    if (await currentRunOfGame(ctx, gameId)) return fail("A run is already in progress. Archive it first.");

    const { data: run, error } = await ctx.admin
        .from("ctt_live_runs")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .insert({ game_id: gameId, name, kind, created_by: ctx.profile.id } as any)
        .select("*")
        .single()
        .overrideTypes<CttLiveRun, { merge: false }>();
    if (isUnique(error)) return fail("A run is already in progress. Archive it first.");
    if (error || !run) return dbError("startRun", error);

    let copied = 0;
    if (copyFrom) {
        const source = await runById(ctx, copyFrom);
        if (source && source.game_id === gameId) {
            const { data: drafts } = await ctx.admin
                .from("ctt_live_auctions")
                .select("*")
                .eq("run_id", copyFrom)
                .order("created_at")
                .overrideTypes<CttLiveAuction[], { merge: false }>();
            const rows = (drafts ?? []).map((a) => ({
                run_id: run.id,
                title: a.title,
                description: a.description,
                winners: a.winners,
                min_bid: a.min_bid,
                max_bid: a.max_bid,
                rank_messages: a.rank_messages,
                board_key: a.board_key,
            }));
            if (rows.length) {
                const { error: copyError } = await insertRows(ctx.admin, "ctt_live_auctions", rows);
                if (copyError) return dbError("startRun copy", copyError);
                copied = rows.length;
            }
        }
    }
    return { ok: true, note: `Started ${name}${copied ? `, with ${copied} auction drafts copied` : ""}.` };
}

async function archiveRun(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const run = await currentRunOfGame(ctx, str(p.gameId));
    if (!run) return fail("There's no current run.");
    const { count } = await ctx.admin.from("ctt_live_auctions").select("id", { count: "exact", head: true }).eq("run_id", run.id).eq("status", "open");
    if (count) return fail("An auction is open. Close it before archiving.");
    if (str(p.confirmName).trim() !== run.name) return fail("Type the run's name exactly to confirm.");
    const { error } = await updateRow(ctx.admin, "ctt_live_runs", run.id, { status: "archived", archived_at: nowIso(), archived_by: ctx.profile.id });
    if (error) return dbError("archiveRun", error);
    return { ok: true, note: `Archived ${run.name}. Its teams no longer see anything.` };
}

// ---------- Teams ----------

async function createTeam(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const run = await currentRunOfGame(ctx, str(p.gameId));
    if (!run) return fail("Start a run first.");
    const { data: last } = await ctx.admin
        .from("ctt_live_teams")
        .select("number")
        .eq("run_id", run.id)
        .order("number", { ascending: false })
        .limit(1)
        .maybeSingle()
        .overrideTypes<{ number: number }, { merge: false }>();
    const number = (last?.number ?? 0) + 1;
    const name = str(p.name).trim() || `Team ${number}`;
    const { error } = await insertRow(ctx.admin, "ctt_live_teams", { run_id: run.id, number, name });
    if (isUnique(error)) return fail(`There's already a team called "${name}" (or two admins created one at once; try again).`);
    if (error) return dbError("createTeam", error);
    return { ok: true, note: `Created ${name}. It stays hidden from its members until you activate it.` };
}

async function renameTeam(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const team = await editableTeam(ctx, str(p.teamId));
    if (isResult(team)) return team;
    const name = str(p.name).trim();
    if (!name) return fail("Team names can't be empty.");
    const { error } = await updateRow(ctx.admin, "ctt_live_teams", team.id, { name });
    if (isUnique(error)) return fail(`There's already a team called "${name}".`);
    if (error) return dbError("renameTeam", error);
    return { ok: true };
}

async function deleteTeam(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const team = await editableTeam(ctx, str(p.teamId));
    if (isResult(team)) return team;
    const { count } = await ctx.admin.from("ctt_live_team_members").select("user_id", { count: "exact", head: true }).eq("team_id", team.id);
    if (count) return fail("Remove or move its members first.");
    const { error } = await ctx.admin.from("ctt_live_teams").delete().eq("id", team.id);
    if (error?.code === "23503") return fail("This team has bids on record, so it can't be deleted.");
    if (error) return dbError("deleteTeam", error);
    return { ok: true };
}

async function setActivated(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const ids = Array.isArray(p.teamIds) ? p.teamIds.filter((x): x is string => typeof x === "string") : [];
    const on = p.on === true;
    for (const id of ids) {
        const team = await editableTeam(ctx, id);
        if (isResult(team)) return team;
    }
    if (!ids.length) return { ok: true, note: "Nothing to change." };
    let query = ctx.admin.from("ctt_live_teams").update({ activated_at: on ? nowIso() : null } as never).in("id", ids);
    query = on ? query.is("activated_at", null) : query.not("activated_at", "is", null);
    const { data, error } = await query.select("id").overrideTypes<{ id: string }[], { merge: false }>();
    if (error) return dbError("setActivated", error);
    const n = data?.length ?? 0;
    return { ok: true, note: `${on ? "Activated" : "Hid"} ${n} team${n === 1 ? "" : "s"}.` };
}

async function addMembers(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const team = await editableTeam(ctx, str(p.teamId));
    if (isResult(team)) return team;
    const ids = Array.isArray(p.personIds) ? p.personIds.filter((x): x is string => typeof x === "string") : [];
    if (!ids.length) return fail("Nobody to add.");
    const { data, error } = await callRpc(ctx.admin, "ctt_live_add_members", { p_team_id: team.id, p_user_ids: ids, p_added_by: ctx.profile.id });
    if (error) {
        const [code, who] = error.message.split(":");
        if (code === "not_eligible" || code === "no_account") {
            const [cqg, ctt] = await Promise.all([
                ctx.admin.from("cqg_profiles").select("name").eq("id", who).maybeSingle().overrideTypes<{ name: string }, { merge: false }>(),
                ctx.admin.from("ctt_profiles").select("name").eq("id", who).maybeSingle().overrideTypes<{ name: string }, { merge: false }>(),
            ]);
            const name = cqg.data?.name ?? ctt.data?.name ?? "Someone";
            return fail(
                code === "not_eligible"
                    ? `${name} isn't an accepted CTT competitor, so can't join a competition run. Nobody was added.`
                    : "One of those accounts no longer exists. Nobody was added."
            );
        }
        if (code === "run_archived") return fail(ARCHIVED);
        return dbError("addMembers", error);
    }
    return { ok: true, note: `Added ${data ?? 0} to ${team.name}.` };
}

async function removeMember(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const team = await editableTeam(ctx, str(p.teamId));
    if (isResult(team)) return team;
    const { error } = await ctx.admin.from("ctt_live_team_members").delete().eq("team_id", team.id).eq("user_id", str(p.personId));
    if (error) return dbError("removeMember", error);
    return { ok: true };
}

// ---------- Auctions ----------

interface AuctionInput {
    title: string;
    description: string;
    winners: number;
    minBid: number;
    maxBid: number;
    rankMessages: string[];
    boardKey: string | null;
}

function readInput(raw: unknown): AuctionInput | string {
    const x = (raw ?? {}) as Record<string, unknown>;
    const input: AuctionInput = {
        title: str(x.title).trim(),
        description: str(x.description).trim(),
        winners: Number(x.winners),
        minBid: Number(x.minBid),
        maxBid: Number(x.maxBid),
        rankMessages: Array.isArray(x.rankMessages) ? x.rankMessages.map((m) => str(m)) : [],
        boardKey: str(x.boardKey).trim().slice(0, 60) || null,
    };
    if (!input.title) return "Give the auction a name.";
    if (!Number.isInteger(input.winners) || input.winners < 1 || input.winners > 20) return "Winners must be a whole number from 1 to 20.";
    if (!Number.isInteger(input.minBid) || !Number.isInteger(input.maxBid) || input.minBid < 0 || input.maxBid < input.minBid)
        return "Bids need a whole-number minimum and a maximum at least as large.";
    input.rankMessages = Array.from({ length: input.winners }, (_, i) => input.rankMessages[i] ?? "");
    return input;
}

async function activatedTeamCount(ctx: Ctx, runId: string): Promise<number> {
    const { count } = await ctx.admin.from("ctt_live_teams").select("id", { count: "exact", head: true }).eq("run_id", runId).not("activated_at", "is", null);
    return count ?? 0;
}

async function saveAuction(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const run = await currentRunOfGame(ctx, str(p.gameId));
    if (!run) return fail("Start a run first.");
    const input = readInput(p.input);
    if (typeof input === "string") return fail(input);
    const start = p.start === true;
    const fields = {
        title: input.title,
        description: input.description,
        winners: input.winners,
        min_bid: input.minBid,
        max_bid: input.maxBid,
        rank_messages: input.rankMessages,
        board_key: input.boardKey,
        ...(start ? { status: "open" as const, opened_at: nowIso() } : {}),
    };

    let error: PostgrestError | null;
    const id = str(p.id);
    if (id) {
        const found = await editableAuction(ctx, id);
        if (isResult(found)) return found;
        if (found.run_id !== run.id) return fail("That auction belongs to another run.");
        if (found.status !== "draft") return fail("Only drafts can be edited.");
        ({ error } = await ctx.admin
            .from("ctt_live_auctions")
            .update(fields as never)
            .eq("id", id)
            .eq("status", "draft"));
    } else {
        ({ error } = await insertRow(ctx.admin, "ctt_live_auctions", { run_id: run.id, ...fields }));
    }
    if (isUnique(error)) return fail("Another auction is open. Close it first.");
    if (error) return dbError("saveAuction", error);
    if (!start) return { ok: true, note: "Draft saved." };
    const active = await activatedTeamCount(ctx, run.id);
    return { ok: true, note: `${input.title} is live for ${active} activated team${active === 1 ? "" : "s"}.` };
}

async function deleteDraft(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const a = await editableAuction(ctx, str(p.id));
    if (isResult(a)) return a;
    if (a.status !== "draft") return fail("Only drafts can be deleted.");
    const { error } = await ctx.admin.from("ctt_live_auctions").delete().eq("id", a.id).eq("status", "draft");
    if (error) return dbError("deleteDraft", error);
    return { ok: true };
}

async function closeAuction(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const a = await editableAuction(ctx, str(p.id));
    if (isResult(a)) return a;
    const { error } = await callRpc(ctx.admin, "ctt_live_close_auction", { p_auction_id: a.id });
    if (error?.message.startsWith("not_open")) return fail("This auction isn't open.");
    if (error) return dbError("closeAuction", error);
    return { ok: true };
}

async function reopenAuction(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const a = await editableAuction(ctx, str(p.id));
    if (isResult(a)) return a;
    if (a.status !== "closed") return fail("Only a closed auction whose results haven't been sent can be reopened.");
    const { error } = await ctx.admin
        .from("ctt_live_auctions")
        .update({ status: "open", closed_at: null } as never)
        .eq("id", a.id)
        .eq("status", "closed");
    if (isUnique(error)) return fail("Another auction is open.");
    if (error) return dbError("reopenAuction", error);
    return { ok: true };
}

async function publishResults(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const a = await editableAuction(ctx, str(p.id));
    if (isResult(a)) return a;
    const raw = (p.messages ?? {}) as Record<string, unknown>;
    const messages: Record<string, string> = {};
    for (const [teamId, text] of Object.entries(raw)) messages[teamId] = str(text);
    const { data, error } = await callRpc(ctx.admin, "ctt_live_publish_results", { p_auction_id: a.id, p_messages: messages });
    if (error?.message.startsWith("missing_message")) return fail("Write a message for every winning team.");
    if (error?.message.startsWith("not_closed")) return fail("Close bidding before sending results.");
    if (error) return dbError("publishResults", error);
    const n = data ?? 0;
    return { ok: true, note: `Results sent to ${n} team${n === 1 ? "" : "s"}.` };
}

async function editAward(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const a = await editableAuction(ctx, str(p.auctionId));
    if (isResult(a)) return a;
    const message = str(p.message).trim();
    if (!message) return fail("The message can't be empty.");
    const { data, error } = await ctx.admin
        .from("ctt_live_awards")
        .update({ message, edited_at: nowIso() } as never)
        .eq("auction_id", a.id)
        .eq("team_id", str(p.teamId))
        .select("team_id")
        .overrideTypes<{ team_id: string }[], { merge: false }>();
    if (error) return dbError("editAward", error);
    if (!data?.length) return fail("No result for that team.");
    return { ok: true };
}

// Test runs only: random bids for activated teams that haven't bid, to rehearse with few people.
async function simulateBids(ctx: Ctx, p: Payload): Promise<ActionResult> {
    const run = await currentRunOfGame(ctx, str(p.gameId));
    if (!run) return fail("Start a run first.");
    if (run.kind !== "test") return fail("Random bids are only for test runs.");
    const { data: a } = await ctx.admin
        .from("ctt_live_auctions")
        .select("*")
        .eq("run_id", run.id)
        .eq("status", "open")
        .maybeSingle()
        .overrideTypes<CttLiveAuction, { merge: false }>();
    if (!a) return fail("Start an auction first.");
    const [{ data: teams }, { data: members }, { data: bids }] = await Promise.all([
        ctx.admin.from("ctt_live_teams").select("id").eq("run_id", run.id).not("activated_at", "is", null).overrideTypes<{ id: string }[], { merge: false }>(),
        ctx.admin.from("ctt_live_team_members").select("team_id").eq("run_id", run.id).overrideTypes<{ team_id: string }[], { merge: false }>(),
        ctx.admin.from("ctt_live_bids").select("team_id").eq("auction_id", a.id).overrideTypes<{ team_id: string }[], { merge: false }>(),
    ]);
    const done = new Set((bids ?? []).map((b) => b.team_id));
    const staffed = new Set((members ?? []).map((m) => m.team_id));
    const rows = (teams ?? [])
        .filter((t) => staffed.has(t.id) && !done.has(t.id))
        .map((t) => ({
            auction_id: a.id,
            team_id: t.id,
            amount: a.min_bid + Math.floor(Math.random() * (a.max_bid - a.min_bid + 1)),
            simulated: true,
        }));
    for (const row of rows) {
        const { error } = await insertRow(ctx.admin, "ctt_live_bids", row);
        if (error && !isUnique(error)) return dbError("simulateBids", error);
    }
    return { ok: true, note: `${rows.length} random test bid${rows.length === 1 ? "" : "s"} added.` };
}

const ACTIONS: Record<string, (ctx: Ctx, p: Payload) => Promise<ActionResult>> = {
    createGame,
    uploadHostConsole,
    removeHostConsole,
    startRun,
    archiveRun,
    createTeam,
    renameTeam,
    deleteTeam,
    setActivated,
    addMembers,
    removeMember,
    saveAuction,
    deleteDraft,
    closeAuction,
    reopenAuction,
    publishResults,
    editAward,
    simulateBids,
};

export async function cttLiveAdminAction(action: string, payload: Payload): Promise<ActionResult> {
    const ctx = await requireAdmin();
    const fn = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
    if (!fn) return fail("Unknown action.");
    return fn(ctx, payload ?? {});
}
