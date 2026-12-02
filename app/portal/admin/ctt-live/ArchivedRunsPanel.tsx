"use client";

import { useState } from "react";
import { clock, rankBids } from "@/lib/ctt-live/logic";
import type { State } from "@/lib/ctt-live/types";
import FeesPanel from "./FeesPanel";
import { RunKindTag } from "./RunControls";

function day(ms: number) {
    return new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " " + clock(ms);
}

// Read-only record of every archived run: its teams, auctions, ranked bids, messages and fees.
export default function ArchivedRunsPanel({ state }: { state: State }) {
    const runs = state.runs.filter((r) => r.status === "archived").sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
    const [selected, setSelected] = useState<string | null>(null);
    const run = runs.find((r) => r.id === selected) ?? null;

    const teamsOf = (runId: string) => state.teams.filter((t) => t.runId === runId);
    const auctionsOf = (runId: string) => state.auctions.filter((a) => a.runId === runId && a.status !== "draft").sort((x, y) => (x.openedAt ?? 0) - (y.openedAt ?? 0));
    const collected = (runId: string) => state.awards.filter((w) => auctionsOf(runId).some((a) => a.id === w.auctionId)).reduce((s, w) => s + w.amount, 0);
    const person = (id: string | null) => (id ? state.people.find((p) => p.id === id)?.name ?? "Unknown" : "Random test bid");

    if (!runs.length) {
        return (
            <div className="event-card" style={{ maxWidth: 560 }}>
                <div className="event-card-body">
                    <span className="tag tag-outline w-fit">No archived runs</span>
                    <p className="text-ink-soft text-sm">When you archive a run, its teams, bids, results and fees are kept here, read-only.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-8">
            <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                    <thead><tr><th>Run</th><th>Type</th><th>Started</th><th>Archived</th><th>Teams</th><th>Auctions</th><th>Fees collected</th><th></th></tr></thead>
                    <tbody>
                        {runs.map((r) => (
                            <tr key={r.id}>
                                <td className="font-semibold text-navy">{r.name}</td>
                                <td><RunKindTag kind={r.kind} /></td>
                                <td className="font-mono text-xs">{day(r.createdAt)}</td>
                                <td className="font-mono text-xs">{r.archivedAt ? day(r.archivedAt) : "—"}</td>
                                <td>{teamsOf(r.id).length}</td>
                                <td>{auctionsOf(r.id).length}</td>
                                <td className="font-mono">{collected(r.id)}</td>
                                <td>
                                    <button type="button" className="text-sm text-sky-deep font-semibold underline underline-offset-2" onClick={() => setSelected(selected === r.id ? null : r.id)}>
                                        {selected === r.id ? "Close" : "View"}
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {run && (
                <div className="flex flex-col gap-6">
                    <div className="flex items-center gap-3 flex-wrap">
                        <span className="tag tag-outline">Archived · read-only</span>
                        <h2 className="font-display font-extrabold text-xl text-navy">{run.name}</h2>
                    </div>

                    <section>
                        <h3 className="eyebrow mb-3 block">Auctions</h3>
                        <div className="flex flex-col gap-4">
                            {auctionsOf(run.id).map((a) => {
                                const ranked = rankBids(state.bids.filter((b) => b.auctionId === a.id));
                                return (
                                    <div key={a.id} className="event-card" style={{ width: "100%" }}>
                                        <div className="event-card-body" style={{ gap: "0.7rem" }}>
                                            <div className="flex items-center gap-3 flex-wrap">
                                                <span className={`tag ${a.status === "published" ? "tag-pink" : "tag-outline"}`}>{a.status === "published" ? "Results sent" : "Results never sent"}</span>
                                                <span className="font-display font-bold text-navy">{a.title}</span>
                                                <span className="text-ink-faint text-xs font-mono">opened {a.openedAt ? clock(a.openedAt) : "—"} · {ranked.length} bids</span>
                                            </div>
                                            <div style={{ overflowX: "auto" }}>
                                                <table className="data-table">
                                                    <thead><tr><th>Rank</th><th>Team</th><th>Bid</th><th>By</th><th>Message sent</th></tr></thead>
                                                    <tbody>
                                                        {ranked.map((b, i) => {
                                                            const w = state.awards.find((x) => x.auctionId === a.id && x.teamId === b.teamId);
                                                            return (
                                                                <tr key={b.id} style={w ? undefined : { opacity: 0.6 }}>
                                                                    <td className="font-mono">{i + 1}</td>
                                                                    <td className="font-semibold text-navy whitespace-nowrap">{state.teams.find((t) => t.id === b.teamId)?.name}</td>
                                                                    <td className="font-mono font-bold">{b.amount}</td>
                                                                    <td className="text-xs">{person(b.userId)}<span className="block font-mono text-ink-faint">{clock(b.at)}</span></td>
                                                                    <td className="text-sm">{w ? w.message : <span className="text-ink-faint text-xs">—</span>}</td>
                                                                </tr>
                                                            );
                                                        })}
                                                        {!ranked.length && <tr><td colSpan={5} className="text-ink-faint text-sm">No bids.</td></tr>}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                            {!auctionsOf(run.id).length && <p className="text-ink-faint text-sm">No auctions were run.</p>}
                        </div>
                    </section>

                    <section>
                        <h3 className="eyebrow mb-3 block">Teams</h3>
                        <div style={{ overflowX: "auto" }}>
                            <table className="data-table">
                                <thead><tr><th>#</th><th>Team</th><th>Status</th><th>Members</th></tr></thead>
                                <tbody>
                                    {teamsOf(run.id).sort((a, b) => a.number - b.number).map((t) => (
                                        <tr key={t.id}>
                                            <td className="font-mono">{t.number}</td>
                                            <td className="font-semibold text-navy whitespace-nowrap">{t.name}</td>
                                            <td><span className={`tag ${t.activatedAt ? "tag-lime" : "tag-outline"}`} style={{ fontSize: "0.65rem" }}>{t.activatedAt ? "Was activated" : "Never activated"}</span></td>
                                            <td className="text-sm text-ink-soft">{t.memberIds.map(person).join(", ")}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section>
                        <h3 className="eyebrow mb-3 block">Fees &amp; export</h3>
                        <FeesPanel
                            state={{ ...state, teams: teamsOf(run.id), auctions: state.auctions.filter((a) => a.runId === run.id) }}
                            fileTag={run.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}
                        />
                    </section>
                </div>
            )}
        </div>
    );
}
