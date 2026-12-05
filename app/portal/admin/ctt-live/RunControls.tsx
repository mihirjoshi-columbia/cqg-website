"use client";

import { useState } from "react";
import { act } from "./act";
import { clock } from "@/lib/ctt-live/logic";
import type { Run, RunKind, State } from "@/lib/ctt-live/types";

type Refresh = () => void;

export function RunKindTag({ kind }: { kind: RunKind }) {
    return <span className={`tag ${kind === "test" ? "tag-sky" : "tag-pink"}`}>{kind === "test" ? "Test run" : "Competition"}</span>;
}

// The strip above the sub-tabs: what run is current, with Archive.
export function CurrentRunBanner({ run, state, refresh }: { run: Run; state: State; refresh: Refresh }) {
    const [archiving, setArchiving] = useState(false);
    const [confirmName, setConfirmName] = useState("");
    const [error, setError] = useState<string | null>(null);
    const teams = state.teams.filter((t) => t.runId === run.id);
    const active = teams.filter((t) => t.activatedAt).length;
    const auctions = state.auctions.filter((a) => a.runId === run.id && a.status !== "draft").length;
    const open = state.auctions.some((a) => a.runId === run.id && a.status === "open");

    async function archive() {
        const r = await act("archiveRun", { gameId: run.gameId, confirmName });
        if (!r.ok) return setError(r.error);
        setArchiving(false);
        setConfirmName("");
        setError(null);
        refresh();
    }

    return (
        <div className="event-card" style={{ width: "100%" }}>
            <div className="event-card-body" style={{ padding: "1.1rem 1.4rem", gap: "0.8rem" }}>
                <div className="flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3 flex-wrap">
                        <RunKindTag kind={run.kind} />
                        <span className="font-display font-extrabold text-navy text-lg">{run.name}</span>
                        <span className="text-ink-faint text-xs font-mono">
                            started {clock(run.createdAt)} · {teams.length} teams · {active} activated · {auctions} auction{auctions === 1 ? "" : "s"} run
                        </span>
                    </div>
                    {!archiving && (
                        <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => setArchiving(true)}>
                            Archive run
                        </button>
                    )}
                </div>
                {archiving && (
                    <div className="flex flex-col gap-3 border-t border-line pt-3">
                        <p className="text-sm text-ink-soft">
                            Archiving ends this run. Its teams immediately stop seeing anything, and everything (teams, bids, results, fees)
                            is kept read-only under <strong>Archived runs</strong>. Then you can start a fresh run. Type{" "}
                            <span className="font-mono font-semibold text-navy">{run.name}</span> to confirm.
                        </p>
                        {open && <div className="form-banner form-banner-error">An auction is open. Close it before archiving.</div>}
                        <div className="flex gap-2 flex-wrap">
                            <input className="field-input" style={{ maxWidth: 320, padding: "0.5rem 0.7rem" }} value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={run.name} />
                            <button
                                type="button"
                                className="btn-cqg btn-sm"
                                disabled={confirmName.trim() !== run.name || open}
                                style={{ background: "#C23B4A", color: "#fff", opacity: confirmName.trim() !== run.name || open ? 0.5 : 1 }}
                                onClick={archive}
                            >
                                Archive run
                            </button>
                            <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => { setArchiving(false); setConfirmName(""); setError(null); }}>
                                Cancel
                            </button>
                        </div>
                        {error && <div className="form-banner form-banner-error">{error}</div>}
                    </div>
                )}
            </div>
        </div>
    );
}

// Shown when no run is current.
export function StartRunCard({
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
    const archived = state.runs.filter((r) => r.gameId === gameId && r.status === "archived").sort((a, b) => b.createdAt - a.createdAt);
    const [name, setName] = useState("");
    const [kind, setKind] = useState<RunKind>("test");
    const [copyFrom, setCopyFrom] = useState(preset ? "preset" : archived[0]?.id ?? "");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const drafts = (runId: string) => state.auctions.filter((a) => a.runId === runId).length;

    async function start() {
        setBusy(true);
        const r = await act("startRun", { gameId, name, kind, copyFrom: copyFrom || null });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        refresh();
    }

    return (
        <div className="event-card" style={{ maxWidth: 620 }}>
            <div className="event-card-body">
                <span className="tag tag-outline w-fit">No run in progress</span>
                <p className="text-ink-soft text-sm">
                    Nobody can see anything right now. Start a run to set up teams and auctions. Teams stay hidden from their members until you
                    activate them.
                </p>
                <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); start(); }}>
                    <div className="field">
                        <label className="field-label" htmlFor="run_name">Run name</label>
                        <input id="run_name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "test" ? "Test run · Wed Dec 2" : "Competition · Sun Dec 6"} />
                        <span className="field-hint">Activated teams see this name at the top of their page.</span>
                    </div>
                    <div className="field">
                        <span className="field-label">Type</span>
                        <div className="field-radio-group">
                            <div className="field-radio-option">
                                <input type="radio" id="kind_test" name="kind" checked={kind === "test"} onChange={() => setKind("test")} />
                                <label htmlFor="kind_test">Test run</label>
                            </div>
                            <div className="field-radio-option">
                                <input type="radio" id="kind_comp" name="kind" checked={kind === "competition"} onChange={() => setKind("competition")} />
                                <label htmlFor="kind_comp">Competition</label>
                            </div>
                        </div>
                        <span className="field-hint">
                            {kind === "test"
                                ? "Any account can be put on a team, including internal members."
                                : "Only accepted CTT competitors can be put on a team."}
                        </span>
                    </div>
                    <div className="field">
                        <label className="field-label" htmlFor="copy_from">Copy auction drafts from</label>
                        <select id="copy_from" className="field-select" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                            <option value="">Nothing (start empty)</option>
                            {preset && (
                                <option value="preset">
                                    {preset.name} ({preset.titles.length} auction{preset.titles.length === 1 ? "" : "s"}, from the host console)
                                </option>
                            )}
                            {archived.map((r) => (
                                <option key={r.id} value={r.id}>
                                    {r.name} ({drafts(r.id)} auction{drafts(r.id) === 1 ? "" : "s"})
                                </option>
                            ))}
                        </select>
                        <span className="field-hint">
                            {copyFrom === "preset"
                                ? `Adds the uploaded host console's auctions as drafts: ${preset?.titles.join(", ")}. Each opens when the console starts its bidding timer, runs on a countdown, and sends results to the top bids by itself.`
                                : "Copies each auction's name, description, limits, countdown and rank messages as fresh drafts. Bids and results aren't copied."}
                        </span>
                    </div>
                    {error && <div className="form-banner form-banner-error">{error}</div>}
                    <button type="submit" className="btn-cqg btn-pink btn-sm w-fit" disabled={busy}>{busy ? "Starting…" : "Start run"}</button>
                </form>
            </div>
        </div>
    );
}
