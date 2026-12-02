// Pure helpers for CTT Live (ranking, paste matching, formatting). Safe to import anywhere.
import type { Auction, Bid, Person, Team } from "./types";

// ---------- Ranking ----------
// Highest bid first, then earliest server time, then bid id (the organizer spec's tie-break).
export function rankBids(bids: Bid[]): Bid[] {
    return [...bids].sort((a, b) => b.amount - a.amount || a.at - b.at || a.id - b.id);
}

export function nextTeamNumber(teams: Team[]): number {
    return teams.reduce((max, t) => Math.max(max, t.number), 0) + 1;
}

export function latestLiveAuction(auctions: Auction[]): Auction | null {
    const live = auctions.filter((a) => a.status !== "draft" && a.openedAt !== null);
    live.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0));
    return live[0] ?? null;
}

// ---------- Name matching for the paste box ----------
export function normalizeName(s: string): string {
    return s
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z@.\s'-]/g, " ")
        .replace(/['-]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

const NICKNAMES: Record<string, string[]> = {
    bob: ["robert"], rob: ["robert"], bobby: ["robert"],
    alex: ["alexander", "alexandra"], mike: ["michael"], chris: ["christopher", "christina"],
    ben: ["benjamin"], sam: ["samuel", "samantha"], will: ["william"], bill: ["william"],
    jake: ["jacob"], nate: ["nathan"], tom: ["thomas"], liz: ["elizabeth"], jess: ["jessica"],
    dan: ["daniel"], danny: ["daniel"], matt: ["matthew"], nick: ["nicholas"], kate: ["katherine"],
};

function editDistance(a: string, b: string): number {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++)
        for (let j = 1; j <= b.length; j++)
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return dp[a.length][b.length];
}

export type MatchStatus = "matched" | "ambiguous" | "suggestion" | "not_found" | "on_other_team" | "already_here" | "duplicate" | "not_eligible";

export interface MatchRow {
    line: number;
    input: string;
    status: MatchStatus;
    candidates: Person[]; // for ambiguous / suggestion
    personId: string | null; // the chosen person, if any
    otherTeam: Team | null; // when they are already on a different team
}

// Spreadsheet rows may be "Name", "Name<TAB>Email" or "Name, School". An email anywhere wins.
function parseLine(raw: string): { name: string; email: string | null } {
    const cells = raw.split(/\t|,/).map((c) => c.trim()).filter(Boolean);
    const email = cells.find((c) => /\S+@\S+\.\S+/.test(c)) ?? null;
    const name = cells.find((c) => !/@/.test(c)) ?? "";
    return { name, email: email?.toLowerCase() ?? null };
}

// `teams` are the current run's teams. In a competition run only accepted competitors can be added;
// a test run takes any account (internal members included).
export function matchPaste(text: string, allPeople: Person[], teams: Team[], targetTeamId: string, competition: boolean): MatchRow[] {
    const people = allPeople;
    const teamOf = new Map<string, Team>();
    for (const t of teams) for (const id of t.memberIds) teamOf.set(id, t);
    const byName = new Map<string, Person[]>();
    for (const p of people) {
        const key = normalizeName(p.name);
        byName.set(key, [...(byName.get(key) ?? []), p]);
    }

    const rows: MatchRow[] = [];
    const seen = new Set<string>();
    text.split(/\r?\n/).forEach((raw, i) => {
        if (!raw.trim()) return;
        const { name, email } = parseLine(raw);
        const input = raw.trim().replace(/\s+/g, " ");
        let candidates: Person[] = [];
        let status: MatchStatus;

        if (email) {
            candidates = people.filter((p) => p.email.toLowerCase() === email);
        } else {
            candidates = byName.get(normalizeName(name)) ?? [];
        }

        if (candidates.length === 1) {
            status = "matched";
        } else if (candidates.length > 1) {
            status = "ambiguous";
        } else {
            // Nicknames and near-misses become suggestions the admin has to confirm.
            const [first, ...rest] = normalizeName(name).split(" ");
            const last = rest.join(" ");
            const nick = NICKNAMES[first] ?? [];
            const sugg = people.filter((p) => {
                const [pf, ...pr] = normalizeName(p.name).split(" ");
                const pl = pr.join(" ");
                if (nick.includes(pf) && pl === last) return true;
                return editDistance(normalizeName(p.name), normalizeName(name)) <= 2;
            });
            candidates = sugg;
            status = sugg.length ? "suggestion" : "not_found";
        }

        let personId = status === "matched" ? candidates[0].id : null;
        let otherTeam: Team | null = null;
        if (competition && status === "matched" && !candidates[0].accepted) {
            status = "not_eligible";
            personId = null;
        }
        if (competition && (status === "ambiguous" || status === "suggestion")) {
            candidates = candidates.filter((p) => p.accepted);
            if (!candidates.length) status = "not_found";
        }
        if (personId) {
            const t = teamOf.get(personId);
            if (t && t.id === targetTeamId) status = "already_here";
            else if (t) {
                status = "on_other_team";
                otherTeam = t;
            }
            if (seen.has(personId)) {
                status = "duplicate";
                personId = null;
            } else seen.add(personId);
        }
        rows.push({ line: i + 1, input, status, candidates, personId, otherTeam });
    });
    return rows;
}

// ---------- Formatting ----------
export function clock(ms: number): string {
    return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

export function elapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function ordinal(n: number): string {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
