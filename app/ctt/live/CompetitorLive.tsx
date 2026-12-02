"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { useNow, usePoll } from "@/lib/ctt-live/client";
import { clock, elapsed, ordinal } from "@/lib/ctt-live/logic";
import type { ActionResult, CompetitorResponse, CompetitorView } from "@/lib/ctt-live/types";

function Card({ children }: { children: React.ReactNode }) {
    return (
        <div className="event-card">
            <div className="event-card-body">{children}</div>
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
            setError(`Enter a whole number from ${a.minBid} to ${a.maxBid}.`);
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
            <div className="flex flex-col gap-3 border-t border-line pt-4">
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
        <form onSubmit={review} className="flex flex-col gap-4 border-t border-line pt-4">
            <div className="field">
                <label className="field-label" htmlFor="bid">Your team&apos;s bid (credits)</label>
                <input
                    className="field-input font-mono"
                    style={{ fontSize: "1.25rem", maxWidth: 200 }}
                    id="bid"
                    name="bid"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={`${a.minBid}–${a.maxBid}`}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                />
                <span className="field-hint">
                    Whole number from {a.minBid} to {a.maxBid}. Anyone on your team can submit, and the first bid is final.
                </span>
            </div>
            {error && <div className="form-banner form-banner-error" role="alert">{error}</div>}
            <button type="submit" className="btn-cqg btn-pink btn-sm w-fit">Submit bid</button>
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
        tag = (
            <div className="flex items-center gap-3 flex-wrap">
                <span className="tag tag-lime w-fit">Bidding open</span>
                <span className="text-ink-faint text-xs font-mono">Open for {elapsed(now - a.openedAt)}</span>
            </div>
        );
        body = a.bid ? (
            <div className="flex flex-col gap-2 border-t border-line pt-4">
                <div className="flex items-center gap-2 text-navy">
                    <Lock size={16} />
                    <span className="field-label" style={{ color: "var(--navy)" }}>Your team&apos;s bid is locked in</span>
                </div>
                <p className="font-display font-extrabold text-navy" style={{ fontSize: "2.2rem", lineHeight: 1 }}>
                    {a.bid.amount} <span className="text-base font-sans font-semibold text-ink-soft">credits</span>
                </p>
                {bidLine}
                <p className="text-ink-faint text-sm">Waiting for organizers to close bidding.</p>
            </div>
        ) : (
            <BidForm view={view} slug={slug} onSubmitted={onSubmitted} />
        );
    } else if (a.status === "closed") {
        tag = <span className="tag tag-outline w-fit">Bidding closed</span>;
        body = (
            <div className="flex flex-col gap-2 border-t border-line pt-4">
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
                <div className="flex flex-col gap-3 border-t border-line pt-4">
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
                <div className="flex flex-col gap-2 border-t border-line pt-4">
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
            <div className="flex flex-col gap-2">
                <h2 className="font-display font-extrabold text-xl text-navy">{a.title}</h2>
                {a.description && <p className="text-ink-soft text-sm whitespace-pre-wrap">{a.description}</p>}
            </div>
            {body}
        </Card>
    );
}

export default function CompetitorLive({ slug, initial, meId }: { slug: string; initial: CompetitorView; meId: string }) {
    const router = useRouter();
    const { data, error, receivedAt, refresh } = usePoll<CompetitorResponse>(`/api/ctt-live/${slug}`, initial);
    const tick = useNow();
    // The server's clock, so "Open for" is right even if this phone's clock is off.
    const now = tick + (data.visible ? data.serverNow - receivedAt : 0);

    // Team hidden or run archived: let the server render the 404.
    useEffect(() => {
        if (!data.visible) router.refresh();
    }, [data.visible, router]);

    const view = data.visible ? data : null;
    if (!view) return <div style={{ minHeight: "calc(100vh - 4rem)" }} />;

    const header = (title: string, sub?: React.ReactNode) => (
        <div className="flex items-start justify-between mb-8 flex-wrap gap-4">
            <div>
                <div className="mb-4">
                    <Link href="/ctt/live" className="text-sm text-sky-deep font-semibold underline underline-offset-2">← CTT Live</Link>
                </div>
                <span className="eyebrow text-pink-deep mb-2">{view.gameName} · {view.runName}</span>
                <h1 className="font-display font-extrabold text-2xl text-navy">{title}</h1>
                {sub && <p className="text-ink-soft text-sm mt-2">{sub}</p>}
            </div>
            <LiveDot ok={!error} />
        </div>
    );

    const team = view.team;
    const members = team.members.map((m, i) => (
        <span key={m.id}>
            {i > 0 && " · "}
            {m.id === meId ? <strong className="text-navy font-semibold">{m.name}</strong> : m.name}
        </span>
    ));

    return (
        <div className="portal-shell">
            {header(team.name, members)}
            <div className="flex flex-col gap-10" style={{ maxWidth: 560 }}>
                <section>
                    <h2 className="eyebrow mb-3 block">Auction</h2>
                    {view.current ? (
                        <CurrentAuction view={view} slug={slug} now={now} onSubmitted={refresh} />
                    ) : (
                        <Card>
                            <span className="tag tag-sky w-fit">Game in progress</span>
                            <p className="font-display font-extrabold text-navy text-xl">Game in progress…</p>
                            <p className="text-ink-soft text-sm">
                                When organizers open an auction it appears here automatically. Keep this page open.
                            </p>
                        </Card>
                    )}
                    {view.current?.status === "published" && (
                        <p className="text-ink-faint text-xs font-mono mt-3">The next auction will appear here automatically.</p>
                    )}
                </section>

                {view.history.length > 0 && (
                    <section>
                        <h2 className="eyebrow mb-3 block">Earlier auctions</h2>
                        <div className="flex flex-col gap-4">
                            {view.history.map((h) => (
                                <Card key={h.id}>
                                    <div className="flex items-center justify-between gap-3 flex-wrap">
                                        <h3 className="font-display font-bold text-navy">{h.title}</h3>
                                        {h.rank ? (
                                            <span className="tag tag-lime">{ordinal(h.rank)} · paid {h.amount}</span>
                                        ) : (
                                            <span className="tag tag-outline">{h.amount !== null ? `Bid ${h.amount} · not in top` : "No bid"}</span>
                                        )}
                                    </div>
                                    {h.message && <p className="text-navy text-sm font-semibold whitespace-pre-wrap">{h.message}</p>}
                                </Card>
                            ))}
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}
