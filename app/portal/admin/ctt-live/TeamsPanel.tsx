"use client";

import { useMemo, useState } from "react";
import { act } from "./act";
import { matchPaste, nextTeamNumber, type MatchRow } from "@/lib/ctt-live/logic";
import type { Person, Run, State, Team } from "@/lib/ctt-live/types";

type Refresh = () => void;

function personLabel(p: Person) {
    return `${p.name} · ${p.school} · ${p.email}`;
}

function AccountTag({ p }: { p: Person }) {
    return (
        <span className="tag tag-outline" style={{ fontSize: "0.62rem", padding: "0.12rem 0.4rem" }}>
            {p.kind === "cqg" ? "CQG" : "CTT"}
        </span>
    );
}

// ---------- Paste → preview → add ----------
function PasteMembers({ team, state, competition, refresh, onClose }: { team: Team; state: State; competition: boolean; refresh: Refresh; onClose: () => void }) {
    const [text, setText] = useState("");
    const [rows, setRows] = useState<MatchRow[] | null>(null);
    const [picks, setPicks] = useState<Record<number, string>>({}); // line -> person id
    const [moves, setMoves] = useState<Record<number, boolean>>({}); // line -> confirm move
    const [msg, setMsg] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const teamOf = useMemo(() => {
        const m = new Map<string, Team>();
        for (const t of state.teams) for (const id of t.memberIds) m.set(id, t);
        return m;
    }, [state.teams]);
    const people = state.people.filter((p) => !competition || p.accepted).sort((a, b) => a.name.localeCompare(b.name));

    function preview() {
        const r = matchPaste(text, state.people, state.teams, team.id, competition);
        setRows(r);
        setPicks({});
        setMoves({});
        setMsg(null);
    }

    // The person each row will add, after the admin's choices; null if skipped.
    function resolved(r: MatchRow): string | null {
        if (r.status === "matched") return r.personId;
        if (r.status === "on_other_team") return moves[r.line] ? r.personId : null;
        if (r.status === "ambiguous" || r.status === "suggestion" || r.status === "not_found") return picks[r.line] ?? null;
        return null;
    }
    const toAdd = rows ? [...new Set(rows.map(resolved).filter((x): x is string => Boolean(x)))] : [];
    const needsAttention = rows ? rows.filter((r) => ["ambiguous", "suggestion", "not_found"].includes(r.status) && !picks[r.line]).length : 0;

    async function add() {
        const moving = toAdd.filter((id) => teamOf.get(id) && teamOf.get(id)!.id !== team.id);
        if (moving.length && !window.confirm(`${moving.length} ${moving.length === 1 ? "person is" : "people are"} on another team and will be moved to ${team.name}. Continue?`)) return;
        setBusy(true);
        const r = await act("addMembers", { teamId: team.id, personIds: toAdd });
        setBusy(false);
        if (!r.ok) return setMsg(r.error);
        refresh();
        onClose();
    }

    function statusTag(r: MatchRow) {
        const map: Record<MatchRow["status"], [string, string]> = {
            matched: ["tag-lime", "Match"],
            already_here: ["tag-outline", "Already on this team"],
            on_other_team: ["tag-pink", `On ${r.otherTeam?.name ?? "another team"}`],
            ambiguous: ["tag-sky", `${r.candidates.length} matches`],
            suggestion: ["tag-sky", "Did you mean?"],
            not_found: ["tag-outline", "Not found"],
            duplicate: ["tag-outline", "Listed twice"],
            not_eligible: ["tag-outline", "Not an accepted competitor"],
        };
        const [cls, label] = map[r.status];
        return <span className={`tag ${cls}`} style={{ fontSize: "0.68rem" }}>{label}</span>;
    }

    function choice(r: MatchRow) {
        if (r.status === "matched" || r.status === "already_here") {
            const p = state.people.find((x) => x.id === (r.personId ?? r.candidates[0]?.id));
            return p ? <span className="text-sm text-navy">{personLabel(p)}</span> : null;
        }
        if (r.status === "on_other_team") {
            const p = state.people.find((x) => x.id === r.personId)!;
            return (
                <label className="flex items-center gap-2 text-sm text-navy">
                    <input type="checkbox" checked={Boolean(moves[r.line])} onChange={(e) => setMoves({ ...moves, [r.line]: e.target.checked })} />
                    Move {p.name} ({p.school}) to {team.name}
                </label>
            );
        }
        if (r.status === "duplicate") return <span className="text-ink-faint text-xs">Skipped</span>;
        if (r.status === "not_eligible") return <span className="text-ink-faint text-xs">Skipped: competition runs only take accepted CTT competitors</span>;
        if (r.status === "suggestion" && r.candidates.length === 1) {
            const p = r.candidates[0];
            const on = teamOf.get(p.id);
            return (
                <label className="flex items-center gap-2 text-sm text-navy">
                    <input
                        type="checkbox"
                        checked={picks[r.line] === p.id}
                        onChange={(e) => {
                            const next = { ...picks };
                            if (e.target.checked) next[r.line] = p.id;
                            else delete next[r.line];
                            setPicks(next);
                        }}
                    />
                    Use {personLabel(p)}{on ? ` (on ${on.name})` : ""}
                </label>
            );
        }
        const options = r.status === "not_found" ? people : r.candidates;
        return (
            <select className="field-select" style={{ padding: "0.45rem 0.6rem", fontSize: "0.85rem" }} value={picks[r.line] ?? ""} onChange={(e) => setPicks({ ...picks, [r.line]: e.target.value })}>
                <option value="">{r.status === "not_found" ? "Search accepted competitors…" : "Choose…"}</option>
                {options.map((p) => (
                    <option key={p.id} value={p.id}>
                        {personLabel(p)}{teamOf.get(p.id) ? ` (on ${teamOf.get(p.id)!.name})` : ""}
                    </option>
                ))}
            </select>
        );
    }

    return (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
            {!rows ? (
                <>
                    <div className="field">
                        <label className="field-label" htmlFor={`paste_${team.id}`}>Paste names from the spreadsheet</label>
                        <textarea
                            id={`paste_${team.id}`}
                            className="field-textarea font-mono"
                            style={{ fontSize: "0.85rem" }}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            placeholder={"One per line. Copy the name column, or name + email columns.\nMaya Patel\nLiam Chen\tlchen@mit.edu"}
                        />
                        <span className="field-hint">Matched against {competition ? "this cycle\u2019s accepted competitors" : "every account (test run)"}. Emails match exactly; names ignore case, accents and spacing.</span>
                    </div>
                    <div className="flex gap-2">
                        <button type="button" className="btn-cqg btn-pink btn-sm" disabled={!text.trim()} onClick={preview}>Preview matches</button>
                        <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={onClose}>Cancel</button>
                    </div>
                </>
            ) : (
                <>
                    <div style={{ overflowX: "auto" }}>
                        <table className="data-table">
                            <thead><tr><th>Pasted</th><th>Status</th><th>Competitor</th></tr></thead>
                            <tbody>
                                {rows.map((r) => (
                                    <tr key={r.line}>
                                        <td className="font-mono text-xs">{r.input}</td>
                                        <td>{statusTag(r)}</td>
                                        <td style={{ minWidth: 280 }}>{choice(r)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {msg && <div className="form-banner form-banner-error">{msg}</div>}
                    {needsAttention > 0 && <p className="field-hint">{needsAttention} row{needsAttention === 1 ? " needs" : "s need"} a choice, or will be skipped.</p>}
                    <div className="flex gap-2 flex-wrap">
                        <button type="button" className="btn-cqg btn-pink btn-sm" disabled={busy || !toAdd.length} onClick={add}>
                            {busy ? "Adding…" : `Add ${toAdd.length} to ${team.name}`}
                        </button>
                        <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => setRows(null)}>Back</button>
                        <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={onClose}>Cancel</button>
                    </div>
                </>
            )}
        </div>
    );
}

// ---------- One team ----------
function TeamCard({ team, state, competition, refresh, expanded, setExpanded }: { team: Team; state: State; competition: boolean; refresh: Refresh; expanded: boolean; setExpanded: (v: boolean) => void }) {
    const [renaming, setRenaming] = useState(false);
    const [name, setName] = useState(team.name);
    const [error, setError] = useState<string | null>(null);
    const members = team.memberIds.map((id) => state.people.find((p) => p.id === id)).filter((p): p is Person => Boolean(p));

    async function rename() {
        const r = await act("renameTeam", { teamId: team.id, name });
        if (!r.ok) return setError(r.error);
        setError(null);
        setRenaming(false);
        refresh();
    }

    async function remove(p: Person) {
        if (!window.confirm(`Remove ${p.name} from ${team.name}?`)) return;
        await act("removeMember", { teamId: team.id, personId: p.id });
        refresh();
    }

    async function toggleActive() {
        const on = !team.activatedAt;
        if (on && !members.length) return setError("Add members before activating.");
        const text = on
            ? `Activate ${team.name}? Its ${members.length} member${members.length === 1 ? "" : "s"} will see the game page right away.`
            : `Hide ${team.name}? Its members stop seeing the game page. Their bids are kept.`;
        if (!window.confirm(text)) return;
        const r = await act("setActivated", { teamIds: [team.id], on });
        if (!r.ok) setError(r.error);
        refresh();
    }

    async function del() {
        if (!window.confirm(`Delete ${team.name}?`)) return;
        const r = await act("deleteTeam", { teamId: team.id });
        if (!r.ok) setError(r.error);
        refresh();
    }

    return (
        <div className="event-card" style={expanded ? { gridColumn: "1 / -1" } : undefined}>
            <div className="event-card-body" style={{ gap: "0.8rem" }}>
                <div className="flex items-start justify-between gap-2">
                    {renaming ? (
                        <form className="flex gap-2 w-full" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                            <input className="field-input" style={{ padding: "0.4rem 0.6rem" }} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                            <button type="submit" className="btn-cqg btn-pink btn-sm">Save</button>
                            <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => { setRenaming(false); setName(team.name); setError(null); }}>Cancel</button>
                        </form>
                    ) : (
                        <>
                            <div>
                                <h3 className="font-display font-bold text-navy">{team.name}</h3>
                                <span className="flex items-center gap-2 mt-1">
                                    <span className={`tag ${team.activatedAt ? "tag-lime" : "tag-outline"}`} style={{ fontSize: "0.65rem", padding: "0.15rem 0.45rem" }}>
                                        {team.activatedAt ? "Activated" : "Hidden"}
                                    </span>
                                    <span className="text-ink-faint text-xs font-mono">#{team.number} · {members.length} member{members.length === 1 ? "" : "s"}</span>
                                </span>
                            </div>
                            <button type="button" className="text-sm text-sky-deep font-semibold underline underline-offset-2" onClick={() => setRenaming(true)}>Rename</button>
                        </>
                    )}
                </div>
                {error && <div className="form-banner form-banner-error">{error}</div>}
                <ul className="flex flex-col">
                    {members.map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-2 border-b border-line py-1.5 last:border-b-0">
                            <span className="min-w-0">
                                <span className="text-sm text-navy font-semibold">{p.name}</span>{" "}
                                <span className="text-ink-faint text-xs">{p.school}</span>
                            </span>
                            <span className="flex items-center gap-2 flex-none">
                                <AccountTag p={p} />
                                <button type="button" className="text-ink-faint text-xs font-semibold underline underline-offset-2" onClick={() => remove(p)}>Remove</button>
                            </span>
                        </li>
                    ))}
                    {!members.length && <li className="text-ink-faint text-sm">No members yet.</li>}
                </ul>
                {expanded ? (
                    <PasteMembers team={team} state={state} competition={competition} refresh={refresh} onClose={() => setExpanded(false)} />
                ) : (
                    <div className="flex items-center gap-3">
                        <button type="button" className="btn-cqg btn-outline-navy btn-sm" onClick={() => setExpanded(true)}>Add members</button>
                        <button type="button" className={`btn-cqg btn-sm ${team.activatedAt ? "btn-outline-navy" : "btn-lime"}`} onClick={toggleActive}>
                            {team.activatedAt ? "Hide" : "Activate"}
                        </button>
                        {!members.length && (
                            <button type="button" className="text-sm font-semibold underline underline-offset-2" style={{ color: "#C23B4A" }} onClick={del}>Delete team</button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

// ---------- Panel ----------
export default function TeamsPanel({ state, run, refresh }: { state: State; run: Run; refresh: Refresh }) {
    const competition = run.kind === "competition";
    const [newName, setNewName] = useState("");
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [showUnassigned, setShowUnassigned] = useState(false);
    const [filter, setFilter] = useState("");

    const placed = new Set(state.teams.flatMap((t) => t.memberIds));
    // Who still needs a team: accepted competitors, in a competition run. (A test run can take any
    // account on the site, so there's no useful "not on a team" list.)
    const unassigned = competition ? state.people.filter((p) => !placed.has(p.id) && p.accepted).sort((a, b) => a.name.localeCompare(b.name)) : [];
    const activated = state.teams.filter((t) => t.activatedAt);
    const hiddenWithMembers = state.teams.filter((t) => !t.activatedAt && t.memberIds.length);

    async function bulk(on: boolean) {
        const list = on ? hiddenWithMembers : activated;
        if (!list.length) return;
        const people = list.reduce((n, t) => n + t.memberIds.length, 0);
        const text = on
            ? `Activate ${list.length} team${list.length === 1 ? "" : "s"}? ${people} people will see the game page right away.`
            : `Hide all ${list.length} activated teams? Their members stop seeing the game page.`;
        if (!window.confirm(text)) return;
        const r = await act("setActivated", { teamIds: list.map((t) => t.id), on });
        setMsg(r.ok ? { ok: true, text: r.note ?? "Done." } : { ok: false, text: r.error });
        refresh();
    }
    const defaultName = `Team ${nextTeamNumber(state.teams)}`;
    const teams = [...state.teams]
        .sort((a, b) => a.number - b.number)
        .filter((t) => {
            if (!filter.trim()) return true;
            const f = filter.toLowerCase();
            return t.name.toLowerCase().includes(f) || t.memberIds.some((id) => state.people.find((p) => p.id === id)?.name.toLowerCase().includes(f));
        });

    async function create() {
        const r = await act("createTeam", { gameId: run.gameId, name: newName });
        setMsg(r.ok ? { ok: true, text: r.note ?? "Created." } : { ok: false, text: r.error });
        if (r.ok) setNewName("");
        refresh();
    }

    return (
        <div className="flex flex-col gap-6">
            <div className="grid gap-6 items-start" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(280px, 380px)" }}>
                <div className="flex flex-col gap-3">
                    <div className="flex gap-8 flex-wrap">
                        <div>
                            <span className="font-display font-extrabold text-navy" style={{ fontSize: "1.8rem" }}>{state.teams.length}</span>
                            <span className="field-label block">Teams</span>
                        </div>
                        <div>
                            <span className="font-display font-extrabold text-navy" style={{ fontSize: "1.8rem" }}>{placed.size}</span>
                            <span className="field-label block">On a team</span>
                        </div>
                        {competition && (
                            <div>
                                <span className="font-display font-extrabold" style={{ fontSize: "1.8rem", color: unassigned.length ? "var(--pink-deep)" : "var(--navy)" }}>{unassigned.length}</span>
                                <span className="field-label block">Accepted, not on a team</span>
                            </div>
                        )}
                        <div>
                            <span className="font-display font-extrabold text-navy" style={{ fontSize: "1.8rem" }}>{activated.length}</span>
                            <span className="field-label block">Teams activated</span>
                        </div>
                    </div>
                    {unassigned.length > 0 && (
                        <button type="button" className="text-sm text-sky-deep font-semibold underline underline-offset-2 w-fit" onClick={() => setShowUnassigned(!showUnassigned)}>
                            {showUnassigned ? "Hide" : "Show"} competitors not on a team
                        </button>
                    )}
                    {showUnassigned && (
                        <div style={{ overflowX: "auto" }}>
                            <table className="data-table">
                                <thead><tr><th>Name</th><th>School</th><th>Email</th><th>Account</th></tr></thead>
                                <tbody>
                                    {unassigned.map((p) => (
                                        <tr key={p.id}>
                                            <td className="font-semibold text-navy">{p.name}</td>
                                            <td>{p.school}</td>
                                            <td className="font-mono text-xs">{p.email}</td>
                                            <td><AccountTag p={p} /></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                <div className="event-card">
                    <div className="event-card-body">
                        <h2 className="font-display font-bold text-navy">Create new team</h2>
                        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create(); }}>
                            <div className="field">
                                <label className="field-label" htmlFor="new_team">Team name</label>
                                <input id="new_team" className="field-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={defaultName} />
                                <span className="field-hint">Leave blank for &ldquo;{defaultName}&rdquo;. You can rename it any time. New teams stay hidden from their members until activated.</span>
                            </div>
                            {msg && <div className={`form-banner ${msg.ok ? "form-banner-success" : "form-banner-error"}`}>{msg.text}</div>}
                            <button type="submit" className="btn-cqg btn-pink btn-sm w-fit">Create {newName.trim() || defaultName}</button>
                        </form>
                    </div>
                </div>
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3 flex-wrap">
                    <h2 className="eyebrow block">All teams</h2>
                    <button type="button" className="btn-cqg btn-lime btn-sm" disabled={!hiddenWithMembers.length} onClick={() => bulk(true)}>
                        Activate all hidden teams ({hiddenWithMembers.length})
                    </button>
                    <button type="button" className="btn-cqg btn-outline-navy btn-sm" disabled={!activated.length} onClick={() => bulk(false)}>
                        Hide all
                    </button>
                </div>
                <input className="field-input" style={{ maxWidth: 280, padding: "0.5rem 0.75rem", fontSize: "0.88rem" }} placeholder="Find a team or competitor" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
            <div className="grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
                {teams.map((t) => (
                    <TeamCard key={t.id} team={t} state={state} competition={competition} refresh={refresh} expanded={expanded === t.id} setExpanded={(v) => setExpanded(v ? t.id : null)} />
                ))}
            </div>
        </div>
    );
}
