// "Default auctions": a host console page may carry ready-made auction drafts for its game, as JSON in
//   <script type="application/json" id="ctt-live-auction-preset">{"name": "...", "auctions": [...]}</script>
// The server reads it when the page is uploaded and keeps it with the page (ctt_live_host_consoles,
// 0029), so the auctions' wording lives only in the database, never in this public repo.

import type { AuctionPreset, PresetAuction } from "./types";

const str = (v: unknown) => (typeof v === "string" ? v : "");

// Checks one auction's fields (the admin form, copied drafts and presets all go through this).
// Returns the cleaned auction, or what's wrong with it.
export function checkAuction(raw: unknown): PresetAuction | string {
    const x = (raw ?? {}) as Record<string, unknown>;
    const duration = x.durationSeconds === null || x.durationSeconds === undefined || x.durationSeconds === "" ? null : Number(x.durationSeconds);
    const a: PresetAuction = {
        title: str(x.title).trim().slice(0, 200),
        description: str(x.description).trim().slice(0, 4000),
        winners: Number(x.winners),
        minBid: Number(x.minBid),
        maxBid: Number(x.maxBid),
        rankMessages: Array.isArray(x.rankMessages) ? x.rankMessages.map((m) => str(m).slice(0, 2000)) : [],
        boardKey: str(x.boardKey).trim().slice(0, 60) || null,
        durationSeconds: duration,
        autoPublish: x.autoPublish === true,
    };
    if (!a.title) return "Give the auction a name.";
    if (!Number.isInteger(a.winners) || a.winners < 1 || a.winners > 20) return "Winners must be a whole number from 1 to 20.";
    if (!Number.isInteger(a.minBid) || !Number.isInteger(a.maxBid) || a.minBid < 0 || a.maxBid < a.minBid || a.maxBid > 2_000_000_000)
        return "Bids need a whole-number minimum and a maximum at least as large.";
    if (a.durationSeconds !== null && (!Number.isInteger(a.durationSeconds) || a.durationSeconds < 5 || a.durationSeconds > 3600))
        return "The countdown must be a whole number of seconds from 5 to 3600, or empty for none.";
    if (a.autoPublish && a.durationSeconds === null) return "Sending results automatically needs a countdown.";
    a.rankMessages = Array.from({ length: a.winners }, (_, i) => a.rankMessages[i] ?? "");
    return a;
}

// The preset in an uploaded page, or null if it has none. A malformed preset is an error, so a typo
// in the page is caught at upload rather than on the day.
export function readPreset(html: string): AuctionPreset | null | string {
    const m = html.match(/<script[^>]*\bid=["']ctt-live-auction-preset["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!m) return null;
    let json: unknown;
    try {
        json = JSON.parse(m[1]);
    } catch {
        return "The page's default auctions aren't valid JSON.";
    }
    const x = (json ?? {}) as Record<string, unknown>;
    const name = str(x.name).trim().slice(0, 80) || "Default auctions";
    if (!Array.isArray(x.auctions) || !x.auctions.length || x.auctions.length > 20) return "The page's default auctions need 1 to 20 auctions.";
    const auctions: PresetAuction[] = [];
    for (const raw of x.auctions) {
        const a = checkAuction(raw);
        if (typeof a === "string") return `Default auction "${str((raw as Record<string, unknown>)?.title) || "?"}": ${a}`;
        auctions.push(a);
    }
    return { name, auctions };
}

// A stored preset (already checked at upload) read back from the database.
export function storedPreset(value: unknown): AuctionPreset | null {
    if (!value || typeof value !== "object") return null;
    const x = value as Record<string, unknown>;
    if (!Array.isArray(x.auctions)) return null;
    const auctions = x.auctions.map(checkAuction).filter((a): a is PresetAuction => typeof a !== "string");
    return auctions.length ? { name: str(x.name) || "Default auctions", auctions } : null;
}
