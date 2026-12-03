import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { loadAdminState, loadGames, loadHostConsoleInfo } from "@/lib/ctt-live/server";
import LiveRefresh from "../../cp/LiveRefresh";
import AdminLive from "../AdminLive";

export const dynamic = "force-dynamic";
export const metadata = { title: "CTT Live — CQG Admin" };

const TABS = ["auctions", "teams", "fees", "archived", "console"];

// e.g. /portal/admin/ctt-live/<game-slug>?tab=teams
export default async function Page({
    params,
    searchParams,
}: {
    params: Promise<{ game: string }>;
    searchParams: Promise<{ tab?: string }>;
}) {
    const { admin } = await requireAdmin();
    const [{ game: slug }, { tab: rawTab }] = await Promise.all([params, searchParams]);
    const tab = TABS.includes(rawTab ?? "") ? rawTab! : "auctions";
    const game = (await loadGames(admin)).find((g) => g.slug === slug);
    if (!game) notFound();
    // The Teams tab matches pasted names against every account, so only it loads the full directory.
    const [state, hostConsole] = await Promise.all([
        loadAdminState(admin, { gameId: game.id, directory: tab === "teams" }),
        tab === "console" ? loadHostConsoleInfo(admin, game.id) : null,
    ]);
    // Every account is reloaded with each refresh on the Teams tab, so it refreshes less often. The
    // Host console tab isn't refreshed at all: nothing on it changes by itself.
    const live = tab === "console" ? null : <LiveRefresh seconds={tab === "teams" ? 5 : 2} />;
    return <AdminLive game={game} tab={tab} state={state} live={live} hostConsole={hostConsole} />;
}
