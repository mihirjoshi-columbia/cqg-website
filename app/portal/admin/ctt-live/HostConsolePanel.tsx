"use client";

import { useRef, useState } from "react";
import { act } from "./act";
import type { BoardInfo, Game, HostConsoleInfo } from "@/lib/ctt-live/types";

const MAX_BYTES = 4_000_000;

// The game's host console: the self-contained HTML page the organizers run on the presenter laptop.
// It's uploaded here (never committed: the repo is public) and served to admins only, at
// /portal/admin/ctt-live/<game-slug>/console. It also runs in the frame below, but a tab of its own is
// better on the day: the whole screen, keyboard shortcuts work without clicking into a frame, and its
// "Open projector" window stays tied to that tab.
const CLOCK_WORDS: Record<BoardInfo["clock"]["state"], string> = { before: "before the round", running: "clock running", paused: "clock paused", over: "round over" };

export default function HostConsolePanel({
    game,
    info,
    board,
    hasRun,
    refresh,
}: {
    game: Game;
    info: HostConsoleInfo | null;
    board: BoardInfo | null;
    hasRun: boolean;
    refresh: () => void;
}) {
    const src = `/portal/admin/ctt-live/${game.slug}/console`;
    const fileRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    async function upload(file: File) {
        setMsg(null);
        if (file.size > MAX_BYTES) return setMsg({ ok: false, text: "That file is too large (4 MB at most)." });
        setBusy(true);
        const r = await act("uploadHostConsole", { gameId: game.id, fileName: file.name, html: await file.text() });
        setBusy(false);
        setMsg(r.ok ? { ok: true, text: r.note ?? "Uploaded." } : { ok: false, text: r.error });
        if (r.ok) refresh();
    }

    async function remove() {
        if (!confirm("Remove the host console from this game? Any open console tabs keep running until reloaded.")) return;
        setBusy(true);
        const r = await act("removeHostConsole", { gameId: game.id });
        setBusy(false);
        setMsg(r.ok ? { ok: true, text: r.note ?? "Removed." } : { ok: false, text: r.error });
        if (r.ok) refresh();
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="event-card" style={{ width: "100%" }}>
                <div className="event-card-body" style={{ padding: "1.1rem 1.4rem", gap: "0.8rem" }}>
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                        <div className="flex flex-col gap-1">
                            <span className="tag tag-outline w-fit">Admins only</span>
                            {info ? (
                                <span className="text-sm text-ink-soft">
                                    <span className="font-mono font-semibold text-navy">{info.fileName || "Host console"}</span> · uploaded{" "}
                                    {new Date(info.updatedAt).toLocaleString()}
                                </span>
                            ) : (
                                <span className="text-sm text-ink-soft">No host console uploaded for this game yet.</span>
                            )}
                        </div>
                        <div className="flex gap-2 flex-wrap">
                            {info && (
                                <a href={src} target="_blank" rel="noopener" className="btn-cqg btn-sm">
                                    Open in its own tab ↗
                                </a>
                            )}
                            <button type="button" className="btn-cqg btn-outline-navy btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                                {busy ? "Working…" : info ? "Replace file" : "Upload HTML file"}
                            </button>
                            {info && (
                                <button type="button" className="btn-cqg btn-outline-navy btn-sm" disabled={busy} onClick={remove}>
                                    Remove
                                </button>
                            )}
                            <input
                                ref={fileRef}
                                type="file"
                                accept=".html,.htm,text/html"
                                hidden
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = "";
                                    if (file) upload(file);
                                }}
                            />
                        </div>
                    </div>
                    <p className="text-sm text-ink-soft">
                        <span className="font-semibold text-navy">Competitor dashboard:</span>{" "}
                        {!hasRun
                            ? "start a run first. The console publishes to the game's current run."
                            : board
                              ? `last published ${new Date(board.updatedAt).toLocaleTimeString()} (${CLOCK_WORDS[board.clock.state]}, minute ${Math.floor(board.clock.elapsed / 60)}). ${board.auctionRows.length} row${board.auctionRows.length === 1 ? "" : "s"} can be linked to auctions.`
                              : "not published for this run yet. The console publishes when you start the round, at every cue, and when you press Publish now."}
                    </p>
                    <p className="text-xs text-ink-faint">
                        Run the round from its own tab on the presenter laptop, then use its Open projector button for the second screen. The console
                        keeps its state for that tab only, so reloading it resumes with the clock paused, but another laptop or tab starts fresh.
                        Bidding itself still runs from the Auctions tab.
                    </p>
                    {msg && <div className={`form-banner ${msg.ok ? "form-banner-success" : "form-banner-error"}`} role="status">{msg.text}</div>}
                </div>
            </div>
            {info && (
                <iframe
                    key={info.updatedAt}
                    src={src}
                    title="Host console"
                    allow="fullscreen"
                    style={{ width: "100%", height: "85vh", border: "1px solid var(--color-line, #d6dde8)", background: "#05172f" }}
                />
            )}
        </div>
    );
}
