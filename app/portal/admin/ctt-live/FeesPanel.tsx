"use client";

import { rankBids } from "@/lib/ctt-live/logic";
import type { State } from "@/lib/ctt-live/types";

function csvCell(v: string | number | null) {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function download(name: string, rows: (string | number | null)[][]) {
    const blob = new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
}

// Auction fees per team, to subtract from final equity, plus the full ledger the organizer spec asks for.
export default function FeesPanel({ state, fileTag = "current-run" }: { state: State; fileTag?: string }) {
    const auctions = state.auctions.filter((a) => a.status !== "draft").sort((x, y) => (x.openedAt ?? 0) - (y.openedAt ?? 0));
    const teams = [...state.teams].sort((a, b) => a.number - b.number);
    const fee = (auctionId: string, teamId: string) => state.awards.find((w) => w.auctionId === auctionId && w.teamId === teamId)?.amount ?? 0;
    const total = (teamId: string) => auctions.reduce((s, a) => s + fee(a.id, teamId), 0);
    const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);

    function exportLedger() {
        const rows: (string | number | null)[][] = [["auction", "team", "bid", "submitted_by", "submitted_at", "rank", "won", "message", "sent_at", "first_seen_at"]];
        for (const a of auctions) {
            rankBids(state.bids.filter((b) => b.auctionId === a.id)).forEach((b, i) => {
                const w = state.awards.find((x) => x.auctionId === a.id && x.teamId === b.teamId);
                rows.push([
                    a.title,
                    state.teams.find((t) => t.id === b.teamId)?.name ?? "",
                    b.amount,
                    state.people.find((p) => p.id === b.userId)?.name ?? "",
                    iso(b.at),
                    i + 1,
                    w ? "yes" : "no",
                    w?.message ?? null,
                    iso(w?.publishedAt ?? null),
                    iso(w?.firstSeenAt ?? null),
                ]);
            });
        }
        download(`ctt-auction-ledger-${fileTag}.csv`, rows);
    }

    function exportFees() {
        download(`ctt-auction-fees-${fileTag}.csv`, [["team", ...auctions.map((a) => a.title), "total_fees"], ...teams.map((t) => [t.name, ...auctions.map((a) => fee(a.id, t.id)), total(t.id)])]);
    }

    function exportTeams() {
        const rows: (string | number | null)[][] = [["team_number", "team", "activated", "name", "email", "school", "account"]];
        for (const t of teams)
            for (const id of t.memberIds) {
                const p = state.people.find((x) => x.id === id);
                if (p) rows.push([t.number, t.name, t.activatedAt ? "yes" : "no", p.name, p.email, p.school, p.kind === "cqg" ? "CQG" : "CTT"]);
            }
        download(`ctt-teams-${fileTag}.csv`, rows);
    }

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-ink-faint text-sm">Winning bids per team. Subtract the total from each team&apos;s final equity.</p>
                <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={exportFees} className="btn-cqg btn-outline-navy btn-sm">Export fees CSV</button>
                    <button type="button" onClick={exportLedger} className="btn-cqg btn-outline-navy btn-sm">Export full ledger CSV</button>
                    <button type="button" onClick={exportTeams} className="btn-cqg btn-outline-navy btn-sm">Export teams CSV</button>
                </div>
            </div>
            <div style={{ overflowX: "auto" }}>
                <table className="data-table">
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>Team</th>
                            {auctions.map((a) => (
                                <th key={a.id} style={{ textAlign: "center" }} title={a.title}>
                                    <span className="block normal-case tracking-normal font-semibold" style={{ maxWidth: 160, whiteSpace: "normal" }}>{a.title}</span>
                                    <span className="block normal-case tracking-normal font-normal">{a.status === "published" ? "sent" : a.status}</span>
                                </th>
                            ))}
                            <th style={{ textAlign: "center" }}>Total fees</th>
                        </tr>
                    </thead>
                    <tbody>
                        {teams.map((t) => (
                            <tr key={t.id}>
                                <td className="font-mono">{t.number}</td>
                                <td className="font-semibold text-navy">{t.name}</td>
                                {auctions.map((a) => {
                                    const f = fee(a.id, t.id);
                                    const bid = state.bids.find((b) => b.auctionId === a.id && b.teamId === t.id);
                                    return (
                                        <td key={a.id} style={{ textAlign: "center" }} className="font-mono">
                                            {f ? <span className="font-bold text-navy">{f}</span> : bid ? <span className="text-ink-faint text-xs">bid {bid.amount}</span> : <span className="text-ink-faint">·</span>}
                                        </td>
                                    );
                                })}
                                <td style={{ textAlign: "center" }} className="font-mono font-bold text-navy">{total(t.id)}</td>
                            </tr>
                        ))}
                        {!auctions.length && (
                            <tr><td colSpan={3} className="text-ink-faint text-sm">No auctions have run yet.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
