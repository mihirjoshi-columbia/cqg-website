"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { usePoll } from "@/lib/ctt-live/client";
import type { HubGame } from "@/lib/ctt-live/types";

const STATUS: Record<HubGame["status"], { tag: string; label: (title: string | null) => string }> = {
    idle: { tag: "tag-sky", label: () => "Game in progress" },
    open: { tag: "tag-lime", label: (t) => `Bidding open${t ? `: ${t}` : ""}` },
    closed: { tag: "tag-outline", label: () => "Bidding closed · results coming" },
    published: { tag: "tag-pink", label: () => "Results are in" },
};

// /ctt/live: tiles for the games this competitor can open.
export default function CompetitorHub({ initial, firstName }: { initial: HubGame[]; firstName: string }) {
    const router = useRouter();
    const { data, error } = usePoll<{ games: HubGame[] }>("/api/ctt-live/hub", { games: initial });
    const games = data.games;

    // Every game went away (run archived or team hidden): let the server render the 404.
    useEffect(() => {
        if (!games.length) router.refresh();
    }, [games.length, router]);

    return (
        <div className="portal-shell">
            <div className="flex items-start justify-between mb-8 flex-wrap gap-4">
                <div>
                    <span className="eyebrow text-pink-deep mb-2 block">CTT</span>
                    <h1 className="font-display font-extrabold text-2xl text-navy">CTT Live</h1>
                    <p className="text-ink-soft text-sm mt-2">Welcome{firstName ? `, ${firstName}` : ""}. Choose a game to open it.</p>
                </div>
                <span className="text-ink-faint text-xs font-mono">
                    <span className={error ? "text-pink-deep" : "text-lime-deep"}>●</span> {error ? "Reconnecting…" : "Live"}
                </span>
            </div>
            <div className="grid gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", maxWidth: 900 }}>
                {games.map((g) => {
                    const st = STATUS[g.status];
                    return (
                        <Link key={g.slug} href={`/ctt/live/${g.slug}`} className="event-card block group" style={{ width: "100%" }}>
                            <div className="event-card-body" style={{ minHeight: 190 }}>
                                <div className="flex items-start justify-between gap-3">
                                    <h2 className="font-display font-extrabold text-2xl text-navy group-hover:text-sky-deep transition-colors">{g.name}</h2>
                                    <ChevronRight className="text-ink-faint group-hover:text-sky-deep transition-colors flex-none mt-1" size={22} />
                                </div>
                                <p className="text-ink-soft text-sm">{g.blurb}</p>
                                <div className="flex flex-col gap-2 border-t border-line pt-3 mt-auto">
                                    <span className={`tag ${st.tag} w-fit`} style={{ whiteSpace: "normal" }}>{st.label(g.title)}</span>
                                    <span className="text-ink-faint text-xs font-mono">Your team: {g.teamName}</span>
                                </div>
                            </div>
                        </Link>
                    );
                })}
            </div>
        </div>
    );
}
