// CTT Live shapes shared by the server loaders and the client components (safe to import anywhere).
// Times are epoch milliseconds. The database tables are in migration 0026_ctt_live.sql.

export type PortalKind = "ctt" | "cqg";

export interface Person {
    id: string;
    name: string;
    email: string;
    school: string;
    kind: PortalKind; // which login they use: external CTT account or CQG member account
    accepted: boolean; // accepted CTT competitor this cycle (internal members are not)
}

// A game or part of the tournament in CTT Live. Admins add them; names live only in the database.
export interface Game {
    id: string;
    slug: string;
    name: string;
    blurb: string; // one line on the tile, shown only to admins and to activated teams
}

export type RunKind = "test" | "competition";

export interface Run {
    id: string;
    gameId: string;
    name: string;
    kind: RunKind;
    status: "current" | "archived";
    createdAt: number;
    archivedAt: number | null;
}

export interface Team {
    id: string;
    runId: string;
    number: number;
    name: string;
    memberIds: string[];
    createdAt: number;
    activatedAt: number | null; // null = hidden from its members
}

export type AuctionStatus = "draft" | "open" | "closed" | "published";

export interface Auction {
    id: string;
    runId: string;
    title: string;
    description: string;
    winners: number;
    minBid: number;
    maxBid: number;
    rankMessages: string[]; // drafted ahead, one per rank 1..winners
    boardKey: string | null; // the dashboard row its information belongs to
    durationSeconds: number | null; // countdown length; null = closed by hand
    autoPublish: boolean; // results go out by themselves when the countdown ends
    closesAt: number | null; // database time the countdown ends
    pausedMs: number | null; // time left while paused (bids refused)
    status: AuctionStatus;
    createdAt: number;
    openedAt: number | null;
    closedAt: number | null;
    publishedAt: number | null;
}

export interface Bid {
    id: number; // stable tie-breaker after server time
    auctionId: string;
    teamId: string;
    amount: number;
    userId: string | null; // null for an admin's random test bid
    simulated: boolean;
    at: number; // server clock
}

export interface Award {
    auctionId: string;
    teamId: string;
    rank: number;
    amount: number;
    message: string;
    publishedAt: number;
    editedAt: number | null;
    firstSeenAt: number | null;
}

// Everything the admin screens of one game need. `people` holds everyone on a team (and every bidder)
// in this game's runs, or, when loaded for the Teams tab, every account on the site.
export interface State {
    games: Game[];
    runs: Run[];
    people: Person[];
    teams: Team[];
    auctions: Auction[];
    bids: Bid[];
    awards: Award[];
    boards: BoardInfo[];
}

// ---------- Dashboard ----------
// Published by the game's host console (see 0028_ctt_live_dashboard.sql). The code only knows this
// shape; every word in it comes from the console, so no game details live in this public repo.

export interface BoardRow {
    key: string;
    label: string;
    value: string;
    detail?: string;
    updated?: number; // round minute this row last changed (absent = unchanged since the start)
    auction?: boolean; // an auction's private information belongs to this row
}

export interface BoardSection {
    title: string;
    rows: BoardRow[];
}

export interface BoardFeedItem {
    minute: number;
    title: string;
    detail?: string;
}

export interface BoardClock {
    state: "before" | "running" | "paused" | "over";
    elapsed: number; // seconds of round time at `at`
    duration: number; // seconds
    at: number; // server time (ms) the elapsed value was taken at
}

export interface Board {
    clock: BoardClock;
    sections: BoardSection[];
    feed: BoardFeedItem[];
}

// What admins see about a run's dashboard.
export interface BoardInfo {
    runId: string;
    updatedAt: number;
    clock: BoardClock;
    auctionRows: { key: string; label: string }[];
}

// The competitor's CTT Live hub: only the games they can see right now. Empty = the hub is a 404.
export interface HubGame {
    slug: string;
    name: string;
    blurb: string;
    teamName: string;
    status: "idle" | "open" | "closed" | "published";
    title: string | null;
}

// What a competitor's browser receives: only their own team's data, like the real API.
// When `visible` is false the response carries nothing else (the page shows the site's 404).
export interface CompetitorView {
    serverNow: number;
    visible: true;
    gameName: string;
    runName: string;
    team: { id: string; number: number; name: string; members: { id: string; name: string }[] };
    current: {
        id: string;
        title: string;
        description: string;
        winners: number;
        minBid: number;
        maxBid: number;
        status: Exclude<AuctionStatus, "draft">;
        openedAt: number;
        closedAt: number | null;
        closesAt: number | null; // countdown end (server time); null = no countdown
        pausedMs: number | null; // countdown paused with this much left; bids are refused
        durationSeconds: number | null;
        bid: { amount: number; byName: string; byMe: boolean; at: number } | null;
        result: { won: true; rank: number; amount: number; message: string; editedAt: number | null } | { won: false } | null;
    } | null;
    history: {
        id: string;
        title: string;
        publishedAt: number;
        amount: number | null;
        rank: number | null;
        message: string | null;
    }[];
    // The dashboard: `board` is left out when the caller already has version `boardVersion`.
    boardVersion: number; // 0 = nothing published yet
    board?: Board;
    privateInfo: { boardKey: string | null; title: string; rank: number; message: string }[];
}

// The uploaded host console of a game, without its HTML (served separately, to admins only).
export interface HostConsoleInfo {
    fileName: string;
    updatedAt: number;
}

// An auction an uploaded host console offers as a ready-made draft (its "default auctions").
export interface PresetAuction {
    title: string;
    description: string;
    winners: number;
    minBid: number;
    maxBid: number;
    rankMessages: string[];
    boardKey: string | null;
    durationSeconds: number | null;
    autoPublish: boolean;
}

export interface AuctionPreset {
    name: string;
    auctions: PresetAuction[];
}

export type ActionResult = { ok: true; note?: string } | { ok: false; error: string };

export type CompetitorResponse = CompetitorView | { visible: false };
