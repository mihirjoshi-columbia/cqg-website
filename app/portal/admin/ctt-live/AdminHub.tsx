"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { latestLiveAuction } from "@/lib/ctt-live/logic";
import type { State } from "@/lib/ctt-live/types";
import { RunKindTag } from "./RunControls";
import { act } from "./act";

// A new tile. The name is typed here rather than written in the code (the repo is public).
function AddGame() {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [name, setName] = useState("");
    const [blurb, setBlurb] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function add(e: FormEvent) {
        e.preventDefault();
        setBusy(true);
        const r = await act("createGame", { name, blurb });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        setOpen(false);
        setName("");
        setBlurb("");
        setError(null);
        router.refresh();
    }

    if (!open) {
        return (
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="flex items-center justify-center text-center p-6 text-ink-faint hover:text-sky-deep transition-colors"
                style={{ border: "1.5px dashed var(--line)", minHeight: 210, background: "transparent" }}
            >
                <span className="text-sm font-semibold">+ Add a game or part of the tournament</span>
            </button>
        );
    }
    return (
        <form onSubmit={add} className="flex flex-col gap-3 p-5" style={{ border: "1.5px dashed var(--line)", minHeight: 210 }}>
            <div className="field">
                <label className="field-label" htmlFor="game_name">Name</label>
                <input id="game_name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} required />
                <span className="field-hint">Competitors see it only once their team in it is activated.</span>
            </div>
            <div className="field">
                <label className="field-label" htmlFor="game_blurb">One-line description (optional)</label>
                <input id="game_blurb" className="field-input" value={blurb} onChange={(e) => setBlurb(e.target.value)} />
            </div>
            {error && <div className="form-banner form-banner-error">{error}</div>}
            <div className="flex gap-2">
                <button type="submit" className="btn-cqg btn-pink btn-sm" disabled={busy}>{busy ? "Adding…" : "Add"}</button>
                <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
            </div>
        </form>
    );
}

// /portal/admin/ctt-live: one tile per game or part of the tournament, plus a form to add one.
export default function AdminHub({ state, live }: { state: State; live: React.ReactNode }) {

    return (
        <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <p className="text-ink-soft text-sm" style={{ maxWidth: 640 }}>
                    Games and parts of the tournament that run in CTT Live. Each one has its own runs, teams and activation. Competitors only see
                    a game&apos;s tile once their team in that game is activated.
                </p>
                {live}
            </div>
            {
                <div className="grid gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
                    {state.games.map((game) => {
                        const run = state.runs.find((r) => r.gameId === game.id && r.status === "current") ?? null;
                        const teams = run ? state.teams.filter((t) => t.runId === run.id) : [];
                        const active = teams.filter((t) => t.activatedAt).length;
                        const live = run ? latestLiveAuction(state.auctions.filter((a) => a.runId === run.id)) : null;
                        const archived = state.runs.filter((r) => r.gameId === game.id && r.status === "archived").length;
                        return (
                            <Link key={game.id} href={`/portal/admin/ctt-live/${game.slug}`} className="event-card block group" style={{ width: "100%" }}>
                                <div className="event-card-body" style={{ minHeight: 210 }}>
                                    <div className="flex items-start justify-between gap-3">
                                        <h2 className="font-display font-extrabold text-2xl text-navy group-hover:text-sky-deep transition-colors">{game.name}</h2>
                                        <ChevronRight className="text-ink-faint group-hover:text-sky-deep transition-colors flex-none mt-1" size={22} />
                                    </div>
                                    <p className="text-ink-soft text-sm">{game.blurb}</p>
                                    <div className="flex flex-col gap-2 border-t border-line pt-3 mt-auto">
                                        {run ? (
                                            <>
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <RunKindTag kind={run.kind} />
                                                    <span className="text-sm font-semibold text-navy">{run.name}</span>
                                                </div>
                                                <span className="text-ink-faint text-xs font-mono">
                                                    {teams.length} teams · {active} activated
                                                    {live?.status === "open" ? " · auction open" : live?.status === "closed" ? " · results not sent" : ""}
                                                </span>
                                            </>
                                        ) : (
                                            <span className="text-ink-faint text-xs font-mono">No run in progress · nothing visible to competitors</span>
                                        )}
                                        {archived > 0 && <span className="text-ink-faint text-xs font-mono">{archived} archived run{archived === 1 ? "" : "s"}</span>}
                                    </div>
                                </div>
                            </Link>
                        );
                    })}
                    <AddGame />
                </div>
            }
        </div>
    );
}
