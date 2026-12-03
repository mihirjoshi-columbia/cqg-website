// Checks and trims a dashboard sent by a host console before it's stored (see 0028_ctt_live_dashboard.sql).
// Everything is kept as plain text: the competitor page renders it with React, never as HTML.

import type { Board, BoardClock, BoardFeedItem, BoardRow, BoardSection } from "./types";

const LIMITS = { sections: 12, rows: 40, feed: 120, auctions: 12, ranks: 20 };

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const CLOCK_STATES = ["before", "running", "paused", "over"] as const;

export interface AuctionMessages {
    key: string;
    messages: string[];
}

// `now` is the server's time: the console sends how much round time has elapsed, and the server
// stamps when, so a laptop with a wrong clock can't skew every phone's timer.
export function parseBoardPush(raw: unknown, now: number): { board: Board; auctions: AuctionMessages[] } | string {
    const body = obj(raw);
    const b = obj(body.board);

    const c = obj(b.clock);
    const state = CLOCK_STATES.find((s) => s === c.state);
    const duration = num(c.duration, 60, 6 * 3600);
    const elapsed = num(c.elapsed, 0, 6 * 3600);
    if (!state || duration === null || elapsed === null) return "The dashboard's clock is missing or invalid.";
    const clock: BoardClock = { state, duration, elapsed: Math.min(elapsed, duration), at: now };

    const sections: BoardSection[] = list(b.sections, LIMITS.sections).map((x) => {
        const sec = obj(x);
        const rows: BoardRow[] = list(sec.rows, LIMITS.rows)
            .map((y) => {
                const r = obj(y);
                const row: BoardRow = { key: text(r.key, 60), label: text(r.label, 120), value: text(r.value, 600) };
                const detail = text(r.detail, 1000);
                if (detail) row.detail = detail;
                const updated = num(r.updated, 0, 6 * 60);
                if (updated !== null) row.updated = updated;
                if (r.auction === true) row.auction = true;
                return row;
            })
            .filter((r) => r.key && r.label);
        return { title: text(sec.title, 120), rows };
    });

    const feed: BoardFeedItem[] = list(b.feed, LIMITS.feed)
        .map((x) => {
            const f = obj(x);
            const item: BoardFeedItem = { minute: num(f.minute, 0, 6 * 60) ?? 0, title: text(f.title, 200) };
            const detail = text(f.detail, 1000);
            if (detail) item.detail = detail;
            return item;
        })
        .filter((f) => f.title);

    const auctions: AuctionMessages[] = list(body.auctionMessages, LIMITS.auctions)
        .map((x) => {
            const a = obj(x);
            return { key: text(a.key, 60), messages: list(a.messages, LIMITS.ranks).map((m) => text(m, 2000)) };
        })
        .filter((a) => a.key && a.messages.length > 0 && a.messages.every(Boolean));

    return { board: { clock, sections, feed }, auctions };
}

// Seconds of round time elapsed at `now`, for a clock published at `clock.at` (both server time).
export function boardElapsed(clock: BoardClock, now: number): number {
    const extra = clock.state === "running" ? Math.max(0, (now - clock.at) / 1000) : 0;
    return Math.min(clock.duration, clock.elapsed + extra);
}
