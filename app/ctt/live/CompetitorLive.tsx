"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { useNow, usePoll } from "@/lib/ctt-live/client";
import { clock, elapsed, ordinal } from "@/lib/ctt-live/logic";
import type { ActionResult, Board, CompetitorResponse, CompetitorView } from "@/lib/ctt-live/types";
import { Box, DashboardSections, RoundClock, UpdatesFeed } from "./Dashboard";

function Card({ children }: { children: React.ReactNode }) {
    return (
        <div className="event-card" style={{ width: "100%" }}>
            <div className="event-card-body" style={{ padding: "1rem 1.25rem", gap: "0.65rem" }}>{children}</div>
        </div>
    );
}

function LiveDot({ ok }: { ok: boolean }) {
    return (
        <span className="text-ink-faint text-xs font-mono">
            <span className={ok ? "text-lime-deep" : "text-pink-deep"}>●</span> {ok ? "Live" : "Reconnecting…"}
        </span>
    );
}

// A maximum this large means "no limit", so it isn't shown.
const HUGE_BID = 100_000;
const rangeText = (a: { minBid: number; maxBid: number }) =>
    a.maxBid >= HUGE_BID ? `a whole number of at least ${a.minBid}` : `a whole number from ${a.minBid} to ${a.maxBid}`;
const mmss = (ms: number) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

async function postBid(slug: string, auctionId: string, amount: number): Promise<ActionResult> {
    try {
        const res = await fetch(`/api/ctt-live/${slug}/bid`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ auctionId, amount }),
        });
        return await res.json();
    } catch {
        return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
    }
}

function BidForm({ view, slug, onSubmitted }: { view: CompetitorView; slug: string; onSubmitted: () => void }) {
    const a = view.current!;
    const [amount, setAmount] = useState("");
    const [confirming, setConfirming] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    function review(e: FormEvent) {
        e.preventDefault();
        setError(null);
        const n = Number(amount);
        if (!/^\d+$/.test(amount.trim()) || n < a.minBid || n > a.maxBid) {
            setError(`Enter ${rangeText(a)}.`);
            return;
        }
        setConfirming(n);
    }

    async function submit() {
        if (confirming === null) return;
        setBusy(true);
        const result = await postBid(slug, a.id, confirming);
        setBusy(false);
        setConfirming(null);
        if (!result.ok) setError(result.error);
        onSubmitted();
    }

    if (confirming !== null) {
        return (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
                <p className="text-navy text-sm">
                    Bid <strong className="font-mono text-base">{confirming}</strong> credits for <strong>{view.team.name}</strong>?
                    This is final for your whole team. Neither you nor your teammates can change it.
                </p>
                <div className="flex gap-2">
                    <button type="button" onClick={submit} disabled={busy} className="btn-cqg btn-pink btn-sm">
                        {busy ? "Submitting…" : `Confirm bid of ${confirming}`}
                    </button>
                    <button type="button" onClick={() => setConfirming(null)} disabled={busy} className="btn-cqg btn-outline-navy btn-sm">
                        Cancel
                    </button>
                </div>
            </div>
        );
    }

    return (
        <form onSubmit={review} className="flex flex-col gap-2 border-t border-line pt-3">
            <label className="field-label" htmlFor="bid">Your team&apos;s bid (credits)</label>
            <div className="flex items-center gap-2 flex-wrap">
                <input
                    className="field-input font-mono"
                    style={{ fontSize: "1.2rem", maxWidth: 140, padding: "0.45rem 0.7rem" }}
                    id="bid"
                    name="bid"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={a.maxBid >= HUGE_BID ? "Credits" : `${a.minBid}–${a.maxBid}`}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                />
                <button type="submit" className="btn-cqg btn-pink btn-sm w-fit">Submit bid</button>
            </div>
            <span className="field-hint">
                Bid {rangeText(a)}. Anyone on your team can submit, and the first bid is final.
            </span>
            {error && <div className="form-banner form-banner-error" role="alert">{error}</div>}
        </form>
    );
}

function CurrentAuction({ view, slug, now, onSubmitted }: { view: CompetitorView; slug: string; now: number; onSubmitted: () => void }) {
    const a = view.current!;
    const bidLine = a.bid ? (
        <p className="text-ink-soft text-sm">
            Submitted by {a.bid.byName}
            {a.bid.byMe ? " (you)" : ""} at {clock(a.bid.at)}.
        </p>
    ) : null;

    let tag: React.ReactNode;
    let body: React.ReactNode;

    if (a.status === "open") {
        const timed = a.closesAt !== null;
        const paused = a.pausedMs !== null;
        const left = paused ? a.pausedMs! : (a.closesAt ?? 0) - now;
        tag = (
            <div className="flex items-center gap-3 flex-wrap">
                <span className={`tag ${paused ? "tag-outline" : "tag-lime"} w-fit`}>{paused ? "Bidding paused" : "Bidding open"}</span>
                {timed ? (
                    <span className="font-mono font-bold text-navy" style={{ fontSize: "1.7rem", lineHeight: 1 }} aria-live="off">
                        {left > 0 ? mmss(left) : "0:00"} <span className="text-xs font-sans font-semibold text-ink-faint">{paused ? "left when it resumes" : "left"}</span>
                    </span>
                ) : (
                    <span className="text-ink-faint text-xs font-mono">Open for {elapsed(now - a.openedAt)}</span>
                )}
            </div>
        );
        body = a.bid ? (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
                <div className="flex items-center gap-2 text-navy">
                    <Lock size={16} />
                    <span className="field-label" style={{ color: "var(--navy)" }}>Your team&apos;s bid is locked in</span>
                </div>
                <p className="font-display font-extrabold text-navy" style={{ fontSize: "2.2rem", lineHeight: 1 }}>
                    {a.bid.amount} <span className="text-base font-sans font-semibold text-ink-soft">credits</span>
                </p>
                {bidLine}
                <p className="text-ink-faint text-sm">{timed ? "Bidding closes when the countdown ends." : "Waiting for organizers to close bidding."}</p>
            </div>
        ) : paused ? (
            <p className="text-navy text-sm border-t border-line pt-3">Organizers have paused bidding. You can bid again when the countdown resumes.</p>
        ) : timed && left <= 0 ? (
            <p className="text-navy text-sm border-t border-line pt-3">Time&apos;s up. Bidding is closing.</p>
        ) : (
            <BidForm view={view} slug={slug} onSubmitted={onSubmitted} />
        );
    } else if (a.status === "closed") {
        tag = <span className="tag tag-outline w-fit">Bidding closed</span>;
        body = (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
                {a.bid ? (
                    <>
                        <p className="text-navy text-sm">
                            Your team bid <strong className="font-mono">{a.bid.amount}</strong> credits.
                        </p>
                        {bidLine}
                    </>
                ) : (
                    <p className="text-navy text-sm">Your team didn&apos;t bid in this auction.</p>
                )}
                <p className="text-ink-faint text-sm">Results are on their way. The top {a.winners} teams will see their information here.</p>
            </div>
        );
    } else {
        const r = a.result;
        if (r && r.won) {
            tag = <span className="tag tag-lime w-fit">Top {a.winners} · {ordinal(r.rank)} place</span>;
            body = (
                <div className="flex flex-col gap-2 border-t border-line pt-3">
                    <span className="field-label">Your information</span>
                    <div style={{ background: "var(--paper)", borderLeft: "3px solid var(--lime-deep)", padding: "1rem 1.1rem" }}>
                        <p className="text-navy font-semibold whitespace-pre-wrap" style={{ fontSize: "1.05rem", lineHeight: 1.5 }}>{r.message}</p>
                    </div>
                    {r.editedAt && <p className="field-hint">Updated by organizers at {clock(r.editedAt)}.</p>}
                    <p className="text-ink-soft text-sm">
                        Your team pays its bid of <strong className="font-mono">{r.amount}</strong> credits, deducted from your final score.
                        Keep this to your team.
                    </p>
                </div>
            );
        } else {
            tag = <span className="tag tag-outline w-fit">Not in the top {a.winners}</span>;
            body = (
                <div className="flex flex-col gap-2 border-t border-line pt-3">
                    <p className="text-navy text-sm">
                        {a.bid ? (
                            <>Your team bid <strong className="font-mono">{a.bid.amount}</strong> credits but wasn&apos;t in the top {a.winners}. Nothing is charged.</>
                        ) : (
                            <>Your team didn&apos;t bid in this auction. Nothing is charged.</>
                        )}
                    </p>
                </div>
            );
        }
    }

    return (
        <Card>
            {tag}
            <div className="flex flex-col gap-1">
                <h2 className="font-display font-extrabold text-lg text-navy">{a.title}</h2>
                {a.description && <p className="text-ink-soft text-sm whitespace-pre-wrap">{a.description}</p>}
            </div>
            {body}
        </Card>
    );
}

export default function CompetitorLive({ slug, initial, meId }: { slug: string; initial: CompetitorView; meId: string }) {
    const router = useRouter();
    // The dashboard is only sent when it changes, so the last one received is kept here and the poll
    // says which version this page already has.
    const [board, setBoard] = useState<{ version: number; board: Board | null }>({ version: initial.board ? initial.boardVersion : 0, board: initial.board ?? null });
    const { data, error, receivedAt, refresh } = usePoll<CompetitorResponse>(`/api/ctt-live/${slug}?board=${board.version}`, initial, 1000);
    if (data.visible && data.board && data.boardVersion !== board.version) setBoard({ version: data.boardVersion, board: data.board });
    else if (data.visible && data.boardVersion === 0 && board.board) setBoard({ version: 0, board: null });
    const tick = useNow();
    // The server's clock, so "Open for" is right even if this phone's clock is off.
    const now = tick + (data.visible ? data.serverNow - receivedAt : 0);

    // Team hidden or run archived: let the server render the 404.
    useEffect(() => {
        if (!data.visible) router.refresh();
    }, [data.visible, router]);

    const view = data.visible ? data : null;
    if (!view) return <div style={{ minHeight: "calc(100vh - 4rem)" }} />;

    const team = view.team;
    const members = team.members.map((m, i) => (
        <span key={m.id}>
            {i > 0 && " · "}
            {m.id === meId ? <strong className="text-navy font-semibold">{m.name}</strong> : m.name}
        </span>
    ));
    const b = board.board;

    const auction = view.current ? (
        <CurrentAuction view={view} slug={slug} now={now} onSubmitted={refresh} />
    ) : (
        <div className="bg-white border border-line px-3 py-2 flex items-baseline gap-x-3 flex-wrap">
            <span className="eyebrow" style={{ fontSize: "0.68rem" }}>Auction</span>
            <span className="text-navy font-semibold text-sm">No auction open.</span>
            <span className="text-ink-soft text-xs">One appears here automatically when organizers open it.</span>
        </div>
    );

    return (
        // The whole width of the screen, so most of the dashboard fits without scrolling.
        <div className="mx-auto" style={{ maxWidth: 1800, padding: "1rem 1.25rem 3rem" }}>
            <div className="flex items-center gap-x-4 gap-y-1 flex-wrap mb-3">
                <Link href="/ctt/live" className="text-sm text-sky-deep font-semibold underline underline-offset-2">← CTT Live</Link>
                <span className="eyebrow text-pink-deep" style={{ fontSize: "0.68rem" }}>{view.gameName} · {view.runName}</span>
                <h1 className="font-display font-extrabold text-xl text-navy">{team.name}</h1>
                <span className="text-ink-soft text-sm">{members}</span>
                <span className="ml-auto"><LiveDot ok={!error} /></span>
            </div>

            <div className="grid gap-3 items-start lg:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 flex flex-col gap-3">
                    {b && (
                        <div className="lg:hidden">
                            <RoundClock board={b} now={now} />
                        </div>
                    )}
                    {auction}
                    {b ? (
                        <DashboardSections board={b} privateInfo={view.privateInfo ?? []} />
                    ) : (
                        <Box title="Dashboard">
                            <p className="text-ink-soft text-sm py-1">
                                What your team knows about the game will appear here when the organizers start the round, and it updates by itself.
                            </p>
                        </Box>
                    )}
                </div>

                <aside className="min-w-0 lg:sticky lg:top-3 lg:overflow-y-auto" style={{ maxHeight: "calc(100vh - 1.5rem)" }}>
                    {b && (
                        <div className="hidden lg:block" style={{ marginBottom: "0.75rem" }}>
                            <RoundClock board={b} now={now} />
                        </div>
                    )}
                    {b && (
                        <Box title="Updates · newest first">
                            <UpdatesFeed board={b} />
                        </Box>
                    )}
                    {view.history.length > 0 && (
                        <Box title="Earlier auctions">
                            {view.history.map((h) => (
                                <div key={h.id} className="py-1.5 border-t border-line first:border-t-0">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-navy font-semibold text-sm">{h.title}</span>
                                        <span className="font-mono text-xs text-ink-faint flex-none">
                                            {h.rank ? `${ordinal(h.rank)} · paid ${h.amount}` : h.amount !== null ? `Bid ${h.amount} · not top` : "No bid"}
                                        </span>
                                    </div>
                                    {h.message && <p className="text-navy text-xs font-semibold whitespace-pre-wrap">{h.message}</p>}
                                </div>
                            ))}
                        </Box>
                    )}
                </aside>
            </div>
        </div>
    );
}
