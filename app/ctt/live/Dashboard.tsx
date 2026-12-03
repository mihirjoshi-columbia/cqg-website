"use client";

import { boardElapsed } from "@/lib/ctt-live/board";
import { ordinal } from "@/lib/ctt-live/logic";
import type { Board, BoardRow, CompetitorView } from "@/lib/ctt-live/types";

// Compact pieces of the competitor's game page: the round clock, the dashboard sections and the
// updates feed. All text comes from the game's host console (see 0028_ctt_live_dashboard.sql).

type PrivateInfo = CompetitorView["privateInfo"];

const mmss = (seconds: number) => {
    const s = Math.max(0, Math.floor(seconds));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const minuteLabel = (m: number) => `${String(Math.floor(m)).padStart(2, "0")}:00`;

// A plain bordered box: denser than the site's event cards.
export function Box({ title, children, className = "" }: { title?: React.ReactNode; children: React.ReactNode; className?: string }) {
    return (
        <section className={`bg-white border border-line ${className}`} style={{ breakInside: "avoid", marginBottom: "0.75rem" }}>
            {title && (
                <h2 className="eyebrow block px-3 pt-2 pb-1" style={{ fontSize: "0.68rem" }}>
                    {title}
                </h2>
            )}
            <div className="px-3 pb-2">{children}</div>
        </section>
    );
}

// The round clock, as published by the host console. `now` is server time.
export function RoundClock({ board, now }: { board: Board; now: number }) {
    const c = board.clock;
    const done = boardElapsed(c, now);
    const label = c.state === "before" ? "Not started" : c.state === "over" ? "Round over" : c.state === "paused" ? "Clock paused" : "Time left";
    return (
        <div className="bg-navy text-white flex flex-col justify-center px-4 py-3 h-full" style={{ minHeight: "6.5rem" }}>
            <span className="font-mono uppercase text-xs" style={{ letterSpacing: "0.12em", color: "var(--sky, #6fcbff)" }}>{label}</span>
            <span className="font-mono font-bold" style={{ fontSize: "clamp(2.6rem, 5vw, 4.2rem)", lineHeight: 1, color: c.state === "running" ? "#e8fa0a" : "#c3d2ea" }}>
                {c.state === "before" ? mmss(c.duration) : mmss(c.duration - done)}
            </span>
            {c.state !== "before" && <span className="font-mono text-xs" style={{ color: "#c3d2ea" }}>Elapsed {mmss(Math.min(done, c.duration))}</span>}
        </div>
    );
}

function Row({ row, latest, privateInfo }: { row: BoardRow; latest: number | null; privateInfo: PrivateInfo }) {
    const fresh = row.updated !== undefined && row.updated === latest;
    const mine = row.auction ? privateInfo.filter((p) => p.boardKey === row.key) : [];
    return (
        <div className="py-1.5 border-t border-line first:border-t-0" style={fresh ? { boxShadow: "inset 3px 0 0 var(--pink-deep, #d6407f)", paddingLeft: "0.5rem" } : undefined}>
            <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono uppercase text-ink-faint" style={{ fontSize: "0.66rem", letterSpacing: "0.06em", fontWeight: 600 }}>{row.label}</span>
                {row.updated !== undefined && (
                    <span className={`font-mono flex-none ${fresh ? "text-pink-deep font-semibold" : "text-ink-faint"}`} style={{ fontSize: "0.66rem" }}>
                        {fresh ? "New " : ""}
                        {minuteLabel(row.updated)}
                    </span>
                )}
            </div>
            <p className="text-navy font-semibold whitespace-pre-wrap" style={{ fontSize: "0.88rem", lineHeight: 1.3 }}>{row.value}</p>
            {row.detail && <p className="text-ink-soft whitespace-pre-wrap" style={{ fontSize: "0.78rem", lineHeight: 1.3 }}>{row.detail}</p>}
            {mine.map((p) => (
                <div key={p.title} style={{ background: "var(--paper)", borderLeft: "3px solid var(--lime-deep)", padding: "0.35rem 0.55rem", marginTop: "0.3rem" }}>
                    <span className="font-mono text-ink-faint" style={{ fontSize: "0.66rem" }}>Your team only · {ordinal(p.rank)} in {p.title}</span>
                    <p className="text-navy font-semibold whitespace-pre-wrap" style={{ fontSize: "0.85rem", lineHeight: 1.3 }}>{p.message}</p>
                </div>
            ))}
        </div>
    );
}

// The dashboard's sections, flowing into as many columns as the screen fits. The team's own auction
// information sits in the row it belongs to; anything not linked to a row gets its own box.
export function DashboardSections({ board, privateInfo }: { board: Board; privateInfo: PrivateInfo }) {
    const latest = board.feed.length ? Math.max(...board.feed.map((f) => f.minute)) : null;
    const rowKeys = new Set(board.sections.flatMap((s) => s.rows.filter((r) => r.auction).map((r) => r.key)));
    const unplaced = privateInfo.filter((p) => !p.boardKey || !rowKeys.has(p.boardKey));
    return (
        <div style={{ columnWidth: "300px", columnGap: "0.75rem" }}>
            {unplaced.length > 0 && (
                <Box title="Your private information">
                    {unplaced.map((p) => (
                        <div key={p.title} className="py-1.5 border-t border-line first:border-t-0">
                            <span className="font-mono text-ink-faint" style={{ fontSize: "0.66rem" }}>{ordinal(p.rank)} in {p.title}</span>
                            <p className="text-navy font-semibold whitespace-pre-wrap" style={{ fontSize: "0.85rem" }}>{p.message}</p>
                        </div>
                    ))}
                </Box>
            )}
            {board.sections
                .filter((s) => s.rows.length)
                .map((s, i) => (
                    <Box key={`${s.title}-${i}`} title={s.title}>
                        {s.rows.map((r) => (
                            <Row key={r.key} row={r} latest={latest} privateInfo={privateInfo} />
                        ))}
                    </Box>
                ))}
        </div>
    );
}

// Public updates, newest first.
export function UpdatesFeed({ board }: { board: Board }) {
    const feed = [...board.feed].reverse();
    if (!feed.length) return <p className="text-ink-faint text-sm">No updates yet.</p>;
    return (
        <div>
            {feed.map((f, i) => (
                <div key={`${f.minute}-${i}`} className="flex gap-2 py-1.5 border-t border-line first:border-t-0">
                    <span className="font-mono text-sky-deep flex-none" style={{ fontSize: "0.75rem", minWidth: "2.6rem", paddingTop: "0.1rem" }}>{minuteLabel(f.minute)}</span>
                    <div className="flex flex-col">
                        <span className="text-navy font-semibold" style={{ fontSize: "0.84rem", lineHeight: 1.3 }}>{f.title}</span>
                        {f.detail && <span className="text-ink-soft whitespace-pre-wrap" style={{ fontSize: "0.78rem", lineHeight: 1.3 }}>{f.detail}</span>}
                    </div>
                </div>
            ))}
        </div>
    );
}
