"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import LiveRefresh from "../cp/LiveRefresh";
import type { Game, HostConsoleInfo, State } from "@/lib/ctt-live/types";
import AuctionsPanel from "./AuctionsPanel";
import TeamsPanel from "./TeamsPanel";
import FeesPanel from "./FeesPanel";
import ArchivedRunsPanel from "./ArchivedRunsPanel";
import HostConsolePanel from "./HostConsolePanel";
import { CurrentRunBanner, StartRunCard } from "./RunControls";

const SUBTABS = [
    { key: "auctions", label: "Auctions" },
    { key: "teams", label: "Teams" },
    { key: "fees", label: "Fees & export" },
    { key: "archived", label: "Archived runs" },
    { key: "console", label: "Host console" },
] as const;

// One game's admin screen, e.g. /portal/admin/ctt-live/<game-slug>. `state` holds this game's
// runs only; the server page reloads it every few seconds (LiveRefresh) and after every action, except on
// the Host console tab, which isn't refreshed so its frame isn't disturbed.
export default function AdminLive({
    game,
    tab,
    state,
    refreshSeconds,
    hostConsole,
    preset,
}: {
    game: Game;
    tab: string;
    state: State;
    refreshSeconds: number | null;
    hostConsole: HostConsoleInfo | null;
    preset: { name: string; titles: string[] } | null;
}) {
    const router = useRouter();
    const refresh = () => router.refresh();
    const run = state.runs.find((r) => r.status === "current") ?? null;
    const base = `/portal/admin/ctt-live/${game.slug}`;
    // The panels only ever see the current run's teams and auctions.
    const scoped: State | null = run
        ? {
              ...state,
              teams: state.teams.filter((t) => t.runId === run.id),
              auctions: state.auctions.filter((a) => a.runId === run.id),
              boards: state.boards.filter((b) => b.runId === run.id),
          }
        : null;
    const archivedCount = state.runs.filter((r) => r.status === "archived").length;

    return (
        <div className="flex flex-col gap-6">
            <div className="flex items-center gap-3 flex-wrap">
                <Link href="/portal/admin/ctt-live" className="text-sm text-sky-deep font-semibold underline underline-offset-2">← CTT Live</Link>
                <span className="text-ink-faint">/</span>
                <h2 className="font-display font-extrabold text-xl text-navy">{game.name}</h2>
            </div>
            {run && <CurrentRunBanner run={run} state={state} refresh={refresh} />}
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex gap-2 flex-wrap">
                    {SUBTABS.map((t) => (
                        <Link key={t.key} href={`${base}?tab=${t.key}`} className={`tag ${t.key === tab ? "tag-sky" : "tag-outline"}`}>
                            {t.label}
                            {t.key === "archived" && archivedCount > 0 ? ` (${archivedCount})` : ""}
                        </Link>
                    ))}
                </div>
                {refreshSeconds !== null && <LiveRefresh seconds={refreshSeconds} />}
            </div>
            {tab === "console" ? (
                <HostConsolePanel game={game} info={hostConsole} board={scoped?.boards[0] ?? null} hasRun={Boolean(run)} refresh={refresh} />
            ) : tab === "archived" ? (
                <ArchivedRunsPanel state={state} />
            ) : !scoped ? (
                <StartRunCard gameId={game.id} state={state} preset={preset} refresh={refresh} />
            ) : tab === "teams" ? (
                <TeamsPanel state={scoped} run={run!} refresh={refresh} />
            ) : tab === "fees" ? (
                <FeesPanel state={scoped} />
            ) : (
                <AuctionsPanel gameId={game.id} state={scoped} preset={preset} refresh={refresh} />
            )}
        </div>
    );
}
