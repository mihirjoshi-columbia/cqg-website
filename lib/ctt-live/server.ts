// CTT Live data access for server code only (pages, actions, route handlers). Every function takes a
// service-role client: the ctt_live_* tables have no RLS policies, so callers must have checked who
// is asking first (requireAdmin() for admins, the session for competitors).

import type { SupabaseClient } from "@supabase/supabase-js";
import { callRpc, fetchAllPages } from "@/lib/supabase/helpers";
import type {
    CttLiveAuction,
    CttLiveAward,
    CttLiveBid,
    CttLiveBoard,
    CttLiveGame,
    CttLiveHostConsole,
    CttLiveRun,
    CttLiveTeam,
    CttLiveTeamMember,
    Database,
} from "@/lib/supabase/types";
import type { Board, BoardInfo, CompetitorResponse, Game, HostConsoleInfo, HubGame, Person, State } from "./types";
import { storedPreset } from "./preset";

type Admin = SupabaseClient<Database>;

const ms = (t: string | null): number | null => (t ? new Date(t).getTime() : null);
const msNow = (t: string): number => new Date(t).getTime();

export function toGame(g: CttLiveGame): Game {
    return { id: g.id, slug: g.slug, name: g.name, blurb: g.blurb };
}

export async function loadGames(admin: Admin): Promise<Game[]> {
    const { data, error } = await admin
        .from("ctt_live_games")
        .select("*")
        .order("sort_order")
        .order("name")
        .overrideTypes<CttLiveGame[], { merge: false }>();
    if (error) throw error;
    return (data ?? []).map(toGame);
}

// ---------- Host console ----------

// Which host console file a game has, if any. Leaves out the HTML itself, which can be large.
export async function loadHostConsoleInfo(admin: Admin, gameId: string): Promise<HostConsoleInfo | null> {
    const { data, error } = await admin
        .from("ctt_live_host_consoles")
        .select("file_name, updated_at")
        .eq("game_id", gameId)
        .maybeSingle()
        .overrideTypes<Pick<CttLiveHostConsole, "file_name" | "updated_at">, { merge: false }>();
    if (error) throw error;
    return data ? { fileName: data.file_name, updatedAt: msNow(data.updated_at) } : null;
}

// The names of the uploaded console's default auctions (for the "Add default auctions" buttons).
export async function loadPresetSummary(admin: Admin, gameId: string): Promise<{ name: string; titles: string[] } | null> {
    const { data, error } = await admin
        .from("ctt_live_host_consoles")
        .select("auction_preset")
        .eq("game_id", gameId)
        .maybeSingle()
        .overrideTypes<Pick<CttLiveHostConsole, "auction_preset">, { merge: false }>();
    if (error) return null; // e.g. before migration 0029: just no button
    const preset = storedPreset(data?.auction_preset);
    return preset ? { name: preset.name, titles: preset.auctions.map((a) => a.title) } : null;
}

// ---------- People ----------

type ProfileRow = { id: string; name: string; email: string; school?: string | null };

// Accepted competitors of the most recent CTT cycle (the same rule as ctt_live_is_accepted_competitor),
// with the college they gave on their application.
async function acceptedCompetitors(admin: Admin): Promise<Map<string, string>> {
    const { data: cycle } = await admin
        .from("ctt_cycles")
        .select("id")
        .order("opens_at", { ascending: false })
        .limit(1)
        .maybeSingle()
        .overrideTypes<{ id: string }, { merge: false }>();
    const accepted = new Map<string, string>();
    if (!cycle) return accepted;
    type Row = { cqg_profile_id: string | null; ctt_profile_id: string | null; college: string };
    const rows = await fetchAllPages<Row>((from, to) =>
        admin
            .from("ctt_applications")
            .select("cqg_profile_id, ctt_profile_id, college")
            .eq("cycle_id", cycle.id)
            .in("status", ["accepted", "approved"])
            .order("id")
            .range(from, to)
            .overrideTypes<Row[], { merge: false }>()
    );
    for (const r of rows) {
        const id = r.cqg_profile_id ?? r.ctt_profile_id;
        if (id) accepted.set(id, r.college);
    }
    return accepted;
}

function toPeople(cqg: ProfileRow[], ctt: ProfileRow[], accepted: Map<string, string>): Person[] {
    const people = new Map<string, Person>();
    for (const p of ctt) {
        people.set(p.id, { id: p.id, name: p.name, email: p.email, school: accepted.get(p.id) ?? "", kind: "ctt", accepted: accepted.has(p.id) });
    }
    // A CQG account wins if the same id somehow has both.
    for (const p of cqg) {
        people.set(p.id, { id: p.id, name: p.name, email: p.email, school: accepted.get(p.id) || p.school || "", kind: "cqg", accepted: accepted.has(p.id) });
    }
    return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Every account on the site, for matching pasted names on the Teams tab.
export async function loadDirectory(admin: Admin): Promise<Person[]> {
    const [cqg, ctt, accepted] = await Promise.all([
        fetchAllPages<ProfileRow>((from, to) =>
            admin.from("cqg_profiles").select("id,name,email,school").order("id").range(from, to).overrideTypes<ProfileRow[], { merge: false }>()
        ),
        fetchAllPages<ProfileRow>((from, to) =>
            admin.from("ctt_profiles").select("id,name,email").order("id").range(from, to).overrideTypes<ProfileRow[], { merge: false }>()
        ),
        acceptedCompetitors(admin),
    ]);
    return toPeople(cqg, ctt, accepted);
}

// Just these accounts (team members and bidders).
async function loadPeopleByIds(admin: Admin, ids: string[]): Promise<Person[]> {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const cqg: ProfileRow[] = [];
    const ctt: ProfileRow[] = [];
    for (let i = 0; i < unique.length; i += 200) {
        const chunk = unique.slice(i, i + 200);
        const [a, b] = await Promise.all([
            admin.from("cqg_profiles").select("id,name,email,school").in("id", chunk).overrideTypes<ProfileRow[], { merge: false }>(),
            admin.from("ctt_profiles").select("id,name,email").in("id", chunk).overrideTypes<ProfileRow[], { merge: false }>(),
        ]);
        if (a.error) throw a.error;
        if (b.error) throw b.error;
        cqg.push(...(a.data ?? []));
        ctt.push(...(b.data ?? []));
    }
    return toPeople(cqg, ctt, await acceptedCompetitors(admin));
}

// ---------- Admin state ----------

// One game's runs (current and archived) with their teams, auctions, bids and results. With
// `gameId` null, every game's runs, teams and auctions (for the hub tiles; no bids or people).
export async function loadAdminState(admin: Admin, opts: { gameId: string | null; directory?: boolean }): Promise<State> {
    const games = await loadGames(admin);
    let runQuery = admin.from("ctt_live_runs").select("*").order("created_at", { ascending: false });
    if (opts.gameId) runQuery = runQuery.eq("game_id", opts.gameId);
    const { data: runRows, error: runError } = await runQuery.overrideTypes<CttLiveRun[], { merge: false }>();
    if (runError) throw runError;
    const runs = runRows ?? [];
    const runIds = runs.map((r) => r.id);
    // An auction whose countdown ran out closes (and sends its results) before the admin sees it.
    const currentRun = opts.gameId ? runs.find((r) => r.status === "current") : null;
    if (currentRun) {
        const { error } = await callRpc(admin, "ctt_live_finish_due", { p_run_id: currentRun.id });
        if (error) console.error("[ctt-live] finish_due:", error);
    }
    if (!runIds.length) {
        return { games, runs: [], people: opts.directory ? await loadDirectory(admin) : [], teams: [], auctions: [], bids: [], awards: [], boards: [] };
    }

    const [teamRes, memberRes, auctionRes, boardRes] = await Promise.all([
        admin.from("ctt_live_teams").select("*").in("run_id", runIds).overrideTypes<CttLiveTeam[], { merge: false }>(),
        admin
            .from("ctt_live_team_members")
            .select("*")
            .in("run_id", runIds)
            .order("added_at")
            .overrideTypes<CttLiveTeamMember[], { merge: false }>(),
        admin.from("ctt_live_auctions").select("*").in("run_id", runIds).order("created_at").overrideTypes<CttLiveAuction[], { merge: false }>(),
        admin.from("ctt_live_boards").select("*").in("run_id", runIds).overrideTypes<CttLiveBoard[], { merge: false }>(),
    ]);
    for (const r of [teamRes, memberRes, auctionRes, boardRes]) if (r.error) throw r.error;
    const teamRows = teamRes.data ?? [];
    const memberRows = memberRes.data ?? [];
    const auctionRows = auctionRes.data ?? [];

    let bidRows: CttLiveBid[] = [];
    let awardRows: CttLiveAward[] = [];
    if (opts.gameId && auctionRows.length) {
        const auctionIds = auctionRows.map((a) => a.id);
        const [bidRes, awardRes] = await Promise.all([
            admin.from("ctt_live_bids").select("*").in("auction_id", auctionIds).overrideTypes<CttLiveBid[], { merge: false }>(),
            admin.from("ctt_live_awards").select("*").in("auction_id", auctionIds).overrideTypes<CttLiveAward[], { merge: false }>(),
        ]);
        if (bidRes.error) throw bidRes.error;
        if (awardRes.error) throw awardRes.error;
        bidRows = bidRes.data ?? [];
        awardRows = awardRes.data ?? [];
    }

    const membersOf = new Map<string, string[]>();
    for (const m of memberRows) membersOf.set(m.team_id, [...(membersOf.get(m.team_id) ?? []), m.user_id]);

    let people: Person[] = [];
    if (opts.directory) people = await loadDirectory(admin);
    else if (opts.gameId) {
        const ids = [...memberRows.map((m) => m.user_id), ...bidRows.flatMap((b) => (b.submitted_by ? [b.submitted_by] : []))];
        people = await loadPeopleByIds(admin, ids);
    }

    return {
        games,
        runs: runs.map((r) => ({
            id: r.id,
            gameId: r.game_id,
            name: r.name,
            kind: r.kind,
            status: r.status,
            createdAt: msNow(r.created_at),
            archivedAt: ms(r.archived_at),
        })),
        people,
        teams: teamRows.map((t) => ({
            id: t.id,
            runId: t.run_id,
            number: t.number,
            name: t.name,
            memberIds: membersOf.get(t.id) ?? [],
            createdAt: msNow(t.created_at),
            activatedAt: ms(t.activated_at),
        })),
        auctions: auctionRows.map((a) => ({
            id: a.id,
            runId: a.run_id,
            title: a.title,
            description: a.description,
            winners: a.winners,
            minBid: a.min_bid,
            maxBid: a.max_bid,
            rankMessages: a.rank_messages ?? [],
            boardKey: a.board_key ?? null,
            durationSeconds: a.duration_seconds ?? null,
            autoPublish: a.auto_publish ?? false,
            closesAt: ms(a.closes_at ?? null),
            pausedMs: a.paused_remaining_ms ?? null,
            status: a.status,
            createdAt: msNow(a.created_at),
            openedAt: ms(a.opened_at),
            closedAt: ms(a.closed_at),
            publishedAt: ms(a.published_at),
        })),
        bids: bidRows.map((b) => ({
            id: Number(b.id),
            auctionId: b.auction_id,
            teamId: b.team_id,
            amount: b.amount,
            userId: b.submitted_by,
            simulated: b.simulated,
            at: msNow(b.submitted_at),
        })),
        awards: awardRows.map((w) => ({
            auctionId: w.auction_id,
            teamId: w.team_id,
            rank: w.rank,
            amount: w.amount,
            message: w.message,
            publishedAt: msNow(w.published_at),
            editedAt: ms(w.edited_at),
            firstSeenAt: ms(w.first_seen_at),
        })),
        boards: (boardRes.data ?? []).map(toBoardInfo),
    };
}

function toBoardInfo(row: CttLiveBoard): BoardInfo {
    const board = row.board as unknown as Board;
    return {
        runId: row.run_id,
        updatedAt: msNow(row.updated_at),
        clock: board.clock,
        auctionRows: board.sections.flatMap((sec) => sec.rows.filter((r) => r.auction).map((r) => ({ key: r.key, label: r.label }))),
    };
}

// ---------- Competitor views ----------

// The games this person can open right now (empty = CTT Live is a 404 for them).
export async function loadHub(admin: Admin, userId: string): Promise<HubGame[]> {
    const { data, error } = await callRpc(admin, "ctt_live_hub", { p_user_id: userId });
    if (error) throw error;
    return (data as unknown as HubGame[]) ?? [];
}

// `boardSince` is the dashboard version the caller already has; the board is only sent when newer.
export async function loadCompetitorView(admin: Admin, userId: string, slug: string, boardSince: number | null = null): Promise<CompetitorResponse> {
    const { data, error } = await callRpc(admin, "ctt_live_competitor_view_v2", { p_user_id: userId, p_slug: slug, p_board_since: boardSince });
    if (error) throw error;
    return (data as unknown as CompetitorResponse) ?? { visible: false };
}

// Whether to show the CTT Live button on someone's dashboard. Any error (for example before
// migration 0026 has run) just hides the button, so it can never break a dashboard.
export async function hasVisibleGame(admin: Admin, userId: string): Promise<boolean> {
    try {
        return (await loadHub(admin, userId)).length > 0;
    } catch {
        return false;
    }
}
