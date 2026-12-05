"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useNow } from "@/lib/ctt-live/client";
import { act } from "./act";
import { clock, elapsed, latestLiveAuction, ordinal, rankBids } from "@/lib/ctt-live/logic";
import type { Auction, State } from "@/lib/ctt-live/types";

type Refresh = () => void;

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
    return (
        <div className={`event-card ${className}`} style={{ width: "100%" }}>
            <div className="event-card-body">{children}</div>
        </div>
    );
}

function Banner({ msg }: { msg: { ok: boolean; text: string } | null }) {
    if (!msg) return null;
    return <div className={`form-banner ${msg.ok ? "form-banner-success" : "form-banner-error"}`} role="status">{msg.text}</div>;
}

// ---------- Right column: create / edit form ----------
interface FormValues {
    id: string | null;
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

const EMPTY: FormValues = {
    id: null,
    title: "",
    description: "",
    winners: 5,
    minBid: 1,
    maxBid: 30,
    rankMessages: ["", "", "", "", ""],
    boardKey: null,
    durationSeconds: null,
    autoPublish: false,
};

const toForm = (d: Auction): FormValues => ({
    id: d.id,
    title: d.title,
    description: d.description,
    winners: d.winners,
    minBid: d.minBid,
    maxBid: d.maxBid,
    rankMessages: d.rankMessages,
    boardKey: d.boardKey,
    durationSeconds: d.durationSeconds,
    autoPublish: d.autoPublish,
});

// Bids are effectively unlimited above this; the competitor page then shows no maximum.
const HUGE_BID = 100_000;
const bidRange = (a: { minBid: number; maxBid: number }) => (a.maxBid >= HUGE_BID ? `${a.minBid}+` : `${a.minBid}–${a.maxBid}`);
const mmss = (ms: number) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

type RowOption = { key: string; label: string };

function AuctionForm({
    gameId,
    initial,
    anotherOpen,
    rowOptions,
    onDone,
}: {
    gameId: string;
    initial: FormValues;
    anotherOpen: boolean;
    rowOptions: RowOption[];
    onDone: (note: string) => void;
}) {
    const [v, setV] = useState<FormValues>(initial);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    function setWinners(n: number) {
        const winners = Math.max(1, Math.min(20, Number.isFinite(n) ? n : 1));
        setV((cur) => ({ ...cur, winners, rankMessages: Array.from({ length: winners }, (_, i) => cur.rankMessages[i] ?? "") }));
    }

    async function save(start: boolean) {
        setError(null);
        const empty = v.rankMessages.filter((m) => !m.trim()).length;
        if (start) {
            const lines = [`Start "${v.title || "Untitled"}" now? Every competitor will see it within about 2 seconds.`];
            if (empty) lines.push(`${empty} rank message${empty === 1 ? " is" : "s are"} still empty. You can fill them in after closing.`);
            if (!window.confirm(lines.join("\n\n"))) return;
        }
        setBusy(true);
        const { id, ...input } = v;
        const result = await act("saveAuction", { gameId, id, input, start });
        setBusy(false);
        if (!result.ok) return setError(result.error);
        onDone(result.note ?? "Saved.");
    }

    function onSubmit(e: FormEvent) {
        e.preventDefault();
        save(true);
    }

    return (
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <h2 className="font-display font-bold text-navy">{v.id ? "Edit draft" : "Create new auction"}</h2>
            {error && <div className="form-banner form-banner-error">{error}</div>}
            <div className="field">
                <label className="field-label" htmlFor="a_title">Auction name</label>
                <input id="a_title" className="field-input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="What teams are bidding for" required />
            </div>
            <div className="field">
                <label className="field-label" htmlFor="a_desc">Description (shown to competitors)</label>
                <textarea id="a_desc" className="field-textarea" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} placeholder="What teams are bidding for, and how results work." />
            </div>
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                <div className="field">
                    <label className="field-label" htmlFor="a_win">Winners</label>
                    <input id="a_win" className="field-input" type="number" min={1} max={20} value={v.winners} onChange={(e) => setWinners(parseInt(e.target.value, 10))} />
                </div>
                <div className="field">
                    <label className="field-label" htmlFor="a_min">Min bid</label>
                    <input id="a_min" className="field-input" type="number" min={0} value={v.minBid} onChange={(e) => setV({ ...v, minBid: parseInt(e.target.value, 10) || 0 })} />
                </div>
                <div className="field">
                    <label className="field-label" htmlFor="a_max">Max bid</label>
                    <input id="a_max" className="field-input" type="number" min={0} value={v.maxBid} onChange={(e) => setV({ ...v, maxBid: parseInt(e.target.value, 10) || 0 })} />
                </div>
            </div>

            <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 2fr)" }}>
                <div className="field">
                    <label className="field-label" htmlFor="a_dur">Countdown (s)</label>
                    <input
                        id="a_dur"
                        className="field-input"
                        type="number"
                        min={5}
                        max={3600}
                        placeholder="None"
                        value={v.durationSeconds ?? ""}
                        onChange={(e) => {
                            const n = parseInt(e.target.value, 10);
                            setV({ ...v, durationSeconds: Number.isFinite(n) ? n : null, autoPublish: Number.isFinite(n) ? v.autoPublish : false });
                        }}
                    />
                </div>
                <label className="flex items-center gap-2 text-sm text-ink-soft self-end pb-2">
                    <input type="checkbox" checked={v.autoPublish} disabled={v.durationSeconds === null} onChange={(e) => setV({ ...v, autoPublish: e.target.checked })} />
                    Close and send results automatically when the countdown ends
                </label>
            </div>
            <span className="field-hint -mt-2">
                With a countdown, bidding closes by itself at zero, and you can pause it, add time or end it early. Without one, you close bidding by hand.
            </span>

            <div className="field">
                <label className="field-label" htmlFor="a_row">Dashboard row (optional)</label>
                <select id="a_row" className="field-input" value={v.boardKey ?? ""} onChange={(e) => setV({ ...v, boardKey: e.target.value || null })}>
                    <option value="">None</option>
                    {rowOptions.map((o) => (
                        <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                    {v.boardKey && !rowOptions.some((o) => o.key === v.boardKey) && <option value={v.boardKey}>{v.boardKey} (not on the dashboard)</option>}
                </select>
                <span className="field-hint">
                    {rowOptions.length
                        ? "Winners see their message in this row of their dashboard, and while this is a draft the host console fills in the rank messages from its realization."
                        : "Rows appear here once the host console has published the dashboard for this run (its Publish now button)."}
                </span>
            </div>

            <div className="flex flex-col gap-3 border-t border-line pt-3">
                <span className="field-label" style={{ color: "var(--navy)" }}>Messages to winners, by rank</span>
                <p className="text-ink-faint text-xs -mt-2">
                    Write these ahead of time. When you close bidding they&apos;re filled in next to the winning teams, and you can still edit them before sending.
                </p>
                {v.rankMessages.map((m, i) => (
                    <div className="field" key={i}>
                        <label className="field-label" htmlFor={`a_r${i}`}>{ordinal(i + 1)} place</label>
                        <textarea
                            id={`a_r${i}`}
                            className="field-textarea"
                            style={{ minHeight: "3.6rem" }}
                            value={m}
                            onChange={(e) => setV({ ...v, rankMessages: v.rankMessages.map((x, j) => (j === i ? e.target.value : x)) })}
                            placeholder={i === 0 ? "Exact value" : `Range containing ${i + 1} adjacent values`}
                        />
                    </div>
                ))}
            </div>

            <div className="flex gap-2 flex-wrap pt-1">
                <button type="submit" className="btn-cqg btn-pink btn-sm" disabled={busy || anotherOpen} title={anotherOpen ? "Close the open auction first" : undefined}>
                    {busy ? "Saving…" : "Start auction"}
                </button>
                <button type="button" className="btn-cqg btn-outline-navy btn-sm" disabled={busy} onClick={() => save(false)}>
                    {v.id ? "Save draft" : "Save as draft"}
                </button>
                {v.id && (
                    <button type="button" className="btn-cqg btn-outline-navy btn-sm" disabled={busy} onClick={() => onDone("")}>
                        Cancel
                    </button>
                )}
            </div>
            {anotherOpen && <p className="field-hint">An auction is open. Close it before starting another.</p>}
        </form>
    );
}

// ---------- Left column states ----------
function OpenAuction({ gameId, a, state, refresh }: { gameId: string; a: Auction; state: State; refresh: Refresh }) {
    const now = useNow();
    const [hide, setHide] = useState(false);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const bids = state.bids.filter((b) => b.auctionId === a.id).sort((x, y) => x.at - y.at || x.id - y.id);
    const teams = state.teams.filter((t) => t.memberIds.length && t.activatedAt); // hidden teams can't see or bid
    const bidTeamIds = new Set(bids.map((b) => b.teamId));
    const waiting = teams.filter((t) => !bidTeamIds.has(t.id));
    const teamName = (id: string) => state.teams.find((t) => t.id === id)?.name ?? "Deleted team";
    const person = (id: string | null) => (id ? state.people.find((p) => p.id === id)?.name ?? "Unknown" : "Random test bid");
    const pct = teams.length ? Math.round((bids.length / teams.length) * 100) : 0;

    const testRun = state.runs.find((r) => r.id === a.runId)?.kind === "test";
    const timed = a.closesAt !== null;
    const left = a.pausedMs ?? (a.closesAt ?? 0) - now;

    async function clockOp(op: "pause" | "resume" | "extend" | "finish", seconds?: number) {
        if (op === "finish" && !window.confirm(`End bidding for "${a.title}" now?${a.autoPublish ? " Results go to the top bids straight away." : ""}`)) return;
        setBusy(true);
        const r = await act("auctionClock", { id: a.id, op, seconds });
        setBusy(false);
        setMsg(r.ok ? (r.note ? { ok: true, text: r.note } : null) : { ok: false, text: r.error });
        refresh();
    }

    // Test runs only: random bids for the activated teams that haven't bid, to rehearse closing and
    // sending results with only a few people.
    async function fillRandom() {
        if (!window.confirm(`Add a random bid for each of the ${waiting.length} activated teams that haven't bid?`)) return;
        setBusy(true);
        const r = await act("simulateBids", { gameId });
        setBusy(false);
        setMsg(r.ok ? { ok: true, text: r.note ?? "Done." } : { ok: false, text: r.error });
        refresh();
    }

    async function close() {
        if (!window.confirm(`Close bidding for "${a.title}"? No more bids will be accepted.`)) return;
        setBusy(true);
        const r = await act("closeAuction", { id: a.id });
        setBusy(false);
        if (!r.ok) setMsg({ ok: false, text: r.error });
        refresh();
    }

    return (
        <Card>
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                    <span className={`tag ${a.pausedMs !== null ? "tag-outline" : "tag-lime"}`}>{a.pausedMs !== null ? "Paused · bids refused" : "Open"}</span>
                    {timed ? (
                        <span className="font-mono font-bold text-navy" style={{ fontSize: "1.6rem" }}>{left > 0 ? mmss(left) : "Closing…"}</span>
                    ) : (
                        <span className="font-mono text-sm text-navy">{elapsed(now - (a.openedAt ?? now))}</span>
                    )}
                </div>
                {timed ? (
                    <div className="flex gap-2 flex-wrap">
                        {a.pausedMs !== null ? (
                            <button type="button" onClick={() => clockOp("resume")} disabled={busy} className="btn-cqg btn-outline-navy btn-sm">Resume bidding</button>
                        ) : (
                            <button type="button" onClick={() => clockOp("pause")} disabled={busy} className="btn-cqg btn-outline-navy btn-sm">Pause bidding</button>
                        )}
                        <button type="button" onClick={() => clockOp("extend", 15)} disabled={busy} className="btn-cqg btn-outline-navy btn-sm">+15 s</button>
                        <button type="button" onClick={() => clockOp("extend", 60)} disabled={busy} className="btn-cqg btn-outline-navy btn-sm">+60 s</button>
                        <button type="button" onClick={() => clockOp("finish")} disabled={busy} className="btn-cqg btn-pink btn-sm">End bidding now</button>
                    </div>
                ) : (
                    <button type="button" onClick={close} disabled={busy} className="btn-cqg btn-pink btn-sm">
                        {busy ? "Closing…" : "Close bidding"}
                    </button>
                )}
            </div>
            <div>
                <h2 className="font-display font-extrabold text-xl text-navy">{a.title}</h2>
                <p className="text-ink-faint text-xs font-mono mt-1">
                    Top {a.winners} win · bids {bidRange(a)} · opened {clock(a.openedAt ?? now)}
                    {timed && (a.autoPublish ? " · results go out automatically at zero" : " · closes at zero; you send results")}
                </p>
            </div>
            <Banner msg={msg} />
            <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between">
                    <span className="font-display font-extrabold text-navy" style={{ fontSize: "1.8rem" }}>
                        {bids.length} <span className="text-base text-ink-soft font-sans font-semibold">/ {teams.length} activated teams have bid</span>
                    </span>
                    <label className="flex items-center gap-2 text-xs text-ink-soft">
                        <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
                        Hide amounts (screen sharing)
                    </label>
                </div>
                <div style={{ height: 8, background: "var(--paper-alt)" }}>
                    <div style={{ height: 8, width: `${pct}%`, background: "var(--navy)", transition: "width .3s" }} />
                </div>
            </div>
            <div style={{ overflowX: "auto", maxHeight: 420, overflowY: "auto" }}>
                <table className="data-table">
                    <thead>
                        <tr><th>#</th><th>Team</th><th>Bid</th><th>Submitted by</th><th>Time</th></tr>
                    </thead>
                    <tbody>
                        {bids.map((b, i) => (
                            <tr key={b.id}>
                                <td className="font-mono">{i + 1}</td>
                                <td className="font-semibold text-navy whitespace-nowrap">{teamName(b.teamId)}</td>
                                <td className="font-mono font-bold text-navy">{hide ? "••" : b.amount}</td>
                                <td className="text-ink-soft">{person(b.userId)}</td>
                                <td className="font-mono text-xs">{clock(b.at)}</td>
                            </tr>
                        ))}
                        {!bids.length && <tr><td colSpan={5} className="text-ink-faint text-sm">No bids yet. They appear here as teams submit.</td></tr>}
                    </tbody>
                </table>
            </div>
            {waiting.length > 0 && (
                <p className="text-ink-faint text-xs">
                    <span className="field-label">Waiting on {waiting.length}:</span> {waiting.map((t) => t.name).join(", ")}
                </p>
            )}
            {testRun && waiting.length > 0 && (
                <button type="button" onClick={fillRandom} disabled={busy} className="btn-cqg btn-outline-navy btn-sm w-fit">
                    Fill random bids for teams that haven&apos;t bid (test run)
                </button>
            )}
        </Card>
    );
}

function ClosedAuction({ a, state, refresh }: { a: Auction; state: State; refresh: Refresh }) {
    const ranked = rankBids(state.bids.filter((b) => b.auctionId === a.id));
    const winners = ranked.slice(0, a.winners);
    const [messages, setMessages] = useState<Record<string, string>>(() =>
        Object.fromEntries(winners.map((b, i) => [b.teamId, a.rankMessages[i] ?? ""])),
    );
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const teamName = (id: string) => state.teams.find((t) => t.id === id)?.name ?? "Deleted team";
    const person = (id: string | null) => (id ? state.people.find((p) => p.id === id)?.name ?? "Unknown" : "Random test bid");
    const bidTeamIds = new Set(ranked.map((b) => b.teamId));
    const noBid = state.teams.filter((t) => t.memberIds.length && t.activatedAt && !bidTeamIds.has(t.id));

    async function send() {
        const empty = winners.filter((b) => !(messages[b.teamId] ?? "").trim());
        if (empty.length) return setMsg({ ok: false, text: `Write a message for every winning team (${empty.length} empty).` });
        if (!window.confirm(`Send results to the top ${winners.length} team${winners.length === 1 ? "" : "s"}? They'll see their message within about 2 seconds.`)) return;
        setBusy(true);
        const r = await act("publishResults", { id: a.id, messages });
        setBusy(false);
        if (!r.ok) setMsg({ ok: false, text: r.error });
        refresh();
    }

    async function reopen() {
        if (!window.confirm("Reopen bidding? Bids already in stay locked, and teams that haven't bid can still bid.")) return;
        const r = await act("reopenAuction", { id: a.id });
        if (!r.ok) setMsg({ ok: false, text: r.error });
        refresh();
    }

    const tie = (i: number) =>
        (i > 0 && ranked[i - 1].amount === ranked[i].amount) || (i < ranked.length - 1 && ranked[i + 1].amount === ranked[i].amount);

    return (
        <Card>
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="tag tag-outline">Closed · results not sent</span>
                <div className="flex gap-2">
                    <button type="button" onClick={reopen} className="btn-cqg btn-outline-navy btn-sm">Reopen bidding</button>
                    <button type="button" onClick={send} disabled={busy || !winners.length} className="btn-cqg btn-pink btn-sm">
                        {busy ? "Sending…" : `Send results to top ${winners.length || a.winners}`}
                    </button>
                </div>
            </div>
            <div>
                <h2 className="font-display font-extrabold text-xl text-navy">{a.title}</h2>
                <p className="text-ink-faint text-xs font-mono mt-1">
                    {ranked.length} bids · closed {a.closedAt ? clock(a.closedAt) : ""} · ties go to the earlier bid
                </p>
                {a.autoPublish && (
                    <p className="form-banner form-banner-error mt-2">
                        Results weren&apos;t sent automatically because a winning rank&apos;s message is empty. Fill in the messages and send.
                    </p>
                )}
            </div>
            <Banner msg={msg} />
            <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                    <thead>
                        <tr><th>Rank</th><th>Team</th><th>Bid</th><th>Submitted</th><th style={{ minWidth: 260 }}>Message</th></tr>
                    </thead>
                    <tbody>
                        {ranked.map((b, i) => {
                            const win = i < a.winners;
                            return (
                                <tr key={b.id} style={win ? undefined : { opacity: 0.55 }}>
                                    <td className="font-mono font-bold text-navy">{i + 1}</td>
                                    <td className="font-semibold text-navy whitespace-nowrap">{teamName(b.teamId)}</td>
                                    <td className="font-mono font-bold text-navy">{b.amount}</td>
                                    <td className="text-xs">
                                        <span className="font-mono">{clock(b.at)}</span>
                                        <span className="block text-ink-faint">{person(b.userId)}</span>
                                        {tie(i) && <span className="tag tag-outline mt-1 inline-block" style={{ fontSize: "0.65rem", padding: "0.1rem 0.4rem" }}>tie</span>}
                                    </td>
                                    <td>
                                        {win ? (
                                            <textarea
                                                className="field-textarea"
                                                style={{ minHeight: "5rem", fontSize: "0.85rem" }}
                                                value={messages[b.teamId] ?? ""}
                                                onChange={(e) => setMessages({ ...messages, [b.teamId]: e.target.value })}
                                                placeholder={`Message for ${ordinal(i + 1)} place`}
                                            />
                                        ) : (
                                            <span className="text-ink-faint text-xs">Not in the top {a.winners}</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                        {!ranked.length && <tr><td colSpan={5} className="text-ink-faint text-sm">Nobody bid. Reopen bidding or start the next auction.</td></tr>}
                    </tbody>
                </table>
            </div>
            {noBid.length > 0 && <p className="text-ink-faint text-xs"><span className="field-label">No bid ({noBid.length}):</span> {noBid.map((t) => t.name).join(", ")}</p>}
        </Card>
    );
}

function PublishedAuction({ a, state, refresh }: { a: Auction; state: State; refresh: Refresh }) {
    const awards = state.awards.filter((w) => w.auctionId === a.id).sort((x, y) => x.rank - y.rank);
    const [editing, setEditing] = useState<string | null>(null);
    const [draft, setDraft] = useState("");
    const teamName = (id: string) => state.teams.find((t) => t.id === id)?.name ?? "Deleted team";
    const bidCount = state.bids.filter((b) => b.auctionId === a.id).length;

    async function saveEdit(teamId: string) {
        if (!window.confirm("Update this team's message? They'll see the new text, marked as updated.")) return;
        await act("editAward", { auctionId: a.id, teamId, message: draft });
        setEditing(null);
        refresh();
    }

    return (
        <Card>
            <div className="flex items-center gap-3 flex-wrap">
                <span className="tag tag-pink">Results sent</span>
                <span className="text-ink-faint text-xs font-mono">{a.publishedAt ? clock(a.publishedAt) : ""} · {bidCount} bids</span>
            </div>
            <h2 className="font-display font-extrabold text-xl text-navy">{a.title}</h2>
            <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                    <thead><tr><th>Rank</th><th>Team</th><th>Pays</th><th>Message</th><th>Seen</th></tr></thead>
                    <tbody>
                        {awards.map((w) => (
                            <tr key={w.teamId}>
                                <td className="font-mono font-bold text-navy">{w.rank}</td>
                                <td className="font-semibold text-navy whitespace-nowrap">{teamName(w.teamId)}</td>
                                <td className="font-mono">{w.amount}</td>
                                <td style={{ minWidth: 240 }}>
                                    {editing === w.teamId ? (
                                        <div className="flex flex-col gap-2">
                                            <textarea className="field-textarea" style={{ minHeight: "3.4rem", fontSize: "0.85rem" }} value={draft} onChange={(e) => setDraft(e.target.value)} />
                                            <div className="flex gap-2">
                                                <button type="button" className="btn-cqg btn-pink btn-sm" onClick={() => saveEdit(w.teamId)}>Save</button>
                                                <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="flex flex-col gap-1">
                                            <span className="text-sm text-navy whitespace-pre-wrap">{w.message}</span>
                                            <span className="flex gap-3 items-center">
                                                <button type="button" className="text-sm text-sky-deep font-semibold underline underline-offset-2 w-fit" onClick={() => { setEditing(w.teamId); setDraft(w.message); }}>
                                                    Edit
                                                </button>
                                                {w.editedAt && <span className="field-hint">edited {clock(w.editedAt)}</span>}
                                            </span>
                                        </div>
                                    )}
                                </td>
                                <td className="text-xs whitespace-nowrap">
                                    {w.firstSeenAt ? <span className="text-navy font-semibold">✓ {clock(w.firstSeenAt)}</span> : <span className="text-ink-faint">Not yet</span>}
                                </td>
                            </tr>
                        ))}
                        {!awards.length && <tr><td colSpan={5} className="text-ink-faint text-sm">No winners (nobody bid).</td></tr>}
                    </tbody>
                </table>
            </div>
            <p className="text-ink-faint text-xs">Competitors keep seeing this result until you start the next auction.</p>
        </Card>
    );
}

// ---------- Panel ----------
export default function AuctionsPanel({
    gameId,
    state,
    preset,
    refresh,
}: {
    gameId: string;
    state: State;
    preset: { name: string; titles: string[] } | null;
    refresh: Refresh;
}) {
    const [form, setFormState] = useState<FormValues>(EMPTY);
    // Loading a draft (or clearing the form) remounts AuctionForm with the new values.
    const [formKey, setFormKey] = useState(0);
    const setForm = (v: FormValues) => {
        setFormState(v);
        setFormKey((k) => k + 1);
    };
    const [note, setNote] = useState<string | null>(null);
    useEffect(() => {
        if (!note) return;
        const id = setTimeout(() => setNote(null), 4000);
        return () => clearTimeout(id);
    }, [note]);
    const open = state.auctions.find((a) => a.status === "open") ?? null;
    const latest = latestLiveAuction(state.auctions);
    const current = open ?? (latest && latest.status !== "draft" ? latest : null);
    const drafts = state.auctions.filter((a) => a.status === "draft").sort((x, y) => x.createdAt - y.createdAt);
    // The current run's dashboard rows that an auction's information can belong to.
    const rowOptions = state.boards[0]?.auctionRows ?? [];
    const rowLabel = (key: string | null) => (key ? rowOptions.find((o) => o.key === key)?.label ?? key : null);
    const history = state.auctions
        .filter((a) => a.status === "published" && a.id !== current?.id)
        .sort((x, y) => (y.publishedAt ?? 0) - (x.publishedAt ?? 0));

    async function startDraft(d: Auction) {
        const empty = d.rankMessages.filter((m) => !m.trim()).length;
        const extra = empty ? `\n\n${empty} rank message${empty === 1 ? " is" : "s are"} empty.` : "";
        if (!window.confirm(`Start "${d.title}" now? Every competitor will see it within about 2 seconds.${extra}`)) return;
        const r = await act("saveAuction", { gameId, id: d.id, input: d, start: true });
        setNote(r.ok ? r.note ?? null : r.error);
        refresh();
    }

    async function addPreset() {
        const r = await act("addPresetAuctions", { gameId });
        setNote(r.ok ? r.note ?? null : r.error);
        refresh();
    }

    async function removeDraft(d: Auction) {
        if (!window.confirm(`Delete the draft "${d.title}"?`)) return;
        await act("deleteDraft", { id: d.id });
        if (form.id === d.id) setForm(EMPTY);
        refresh();
    }

    return (
        <div className="grid gap-6 items-start" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(280px, 380px)" }}>
            <div className="flex flex-col gap-6 min-w-0">
                {note && <div className="form-banner form-banner-success">{note}</div>}
                {current?.status === "open" && <OpenAuction key={current.id} gameId={gameId} a={current} state={state} refresh={refresh} />}
                {current?.status === "closed" && <ClosedAuction key={current.id + (current.closedAt ?? "")} a={current} state={state} refresh={refresh} />}
                {current?.status === "published" && <PublishedAuction key={current.id} a={current} state={state} refresh={refresh} />}
                {!current && (
                    <Card>
                        <span className="tag tag-outline w-fit">No auction running</span>
                        <p className="text-ink-soft text-sm">
                            Members of activated teams see &ldquo;Game in progress…&rdquo;. Everyone else sees nothing. Start a draft below, or create a new auction on the right.
                        </p>
                    </Card>
                )}

                <section>
                    <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                        <h2 className="eyebrow block">Drafts</h2>
                        {preset && (
                            <button type="button" onClick={addPreset} className="btn-cqg btn-outline-navy btn-sm" title={`From the host console: ${preset.titles.join(", ")}`}>
                                Add {preset.name}
                            </button>
                        )}
                    </div>
                    <div style={{ overflowX: "auto" }}>
                        <table className="data-table">
                            <thead><tr><th>Auction</th><th>Winners</th><th>Bids</th><th>Messages</th><th></th></tr></thead>
                            <tbody>
                                {drafts.map((d) => {
                                    const filled = d.rankMessages.filter((m) => m.trim()).length;
                                    return (
                                        <tr key={d.id}>
                                            <td>
                                                <span className="font-semibold text-navy">{d.title}</span>
                                                {d.boardKey && <span className="block text-xs text-ink-faint font-mono">Dashboard: {rowLabel(d.boardKey)}</span>}
                                            </td>
                                            <td>{d.winners}</td>
                                            <td className="font-mono text-xs">
                                                {bidRange(d)}
                                                {d.durationSeconds !== null && <span className="block text-ink-faint">{d.durationSeconds} s{d.autoPublish ? " · auto" : ""}</span>}
                                            </td>
                                            <td><span className={`tag ${filled === d.winners ? "tag-lime" : "tag-outline"}`}>{filled}/{d.winners}</span></td>
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <button type="button" onClick={() => startDraft(d)} disabled={Boolean(open)} className="btn-cqg btn-pink btn-sm" title={open ? "Close the open auction first" : undefined}>
                                                        Start
                                                    </button>
                                                    <button type="button" onClick={() => setForm(toForm(d))} className="text-sm text-sky-deep font-semibold underline underline-offset-2">
                                                        Edit
                                                    </button>
                                                    <button type="button" onClick={() => removeDraft(d)} className="text-sm font-semibold underline underline-offset-2" style={{ color: "#C23B4A" }}>
                                                        Delete
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {!drafts.length && <tr><td colSpan={5} className="text-ink-faint text-sm">No drafts. Use &ldquo;Save as draft&rdquo; to prepare auctions ahead of time.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                </section>

                {history.length > 0 && (
                    <section>
                        <h2 className="eyebrow mb-3 block">Earlier auctions</h2>
                        <div style={{ overflowX: "auto" }}>
                            <table className="data-table">
                                <thead><tr><th>Auction</th><th>Opened</th><th>Bids</th><th>Winners</th><th>Collected</th></tr></thead>
                                <tbody>
                                    {history.map((h) => {
                                        const aw = state.awards.filter((w) => w.auctionId === h.id);
                                        return (
                                            <tr key={h.id}>
                                                <td className="font-semibold text-navy">{h.title}</td>
                                                <td className="font-mono text-xs">{h.openedAt ? clock(h.openedAt) : "—"}</td>
                                                <td>{state.bids.filter((b) => b.auctionId === h.id).length}</td>
                                                <td>{aw.length}</td>
                                                <td className="font-mono">{aw.reduce((s, w) => s + w.amount, 0)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}
            </div>

            <Card>
                <AuctionForm
                    key={formKey}
                    gameId={gameId}
                    initial={form}
                    anotherOpen={Boolean(open)}
                    rowOptions={rowOptions}
                    onDone={(n) => {
                        setForm({ ...EMPTY });
                        setNote(n || null);
                        refresh();
                    }}
                />
            </Card>
        </div>
    );
}
