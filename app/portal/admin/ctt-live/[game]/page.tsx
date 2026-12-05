import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { loadAdminState, loadGames, loadHostConsoleInfo, loadPresetSummary } from "@/lib/ctt-live/server";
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
    const [state, hostConsole, preset] = await Promise.all([
        loadAdminState(admin, { gameId: game.id, directory: tab === "teams" }),
        tab === "console" ? loadHostConsoleInfo(admin, game.id) : null,
        // Small (a few KB): the Auctions tab and the Start run form offer the console's default auctions.
        tab === "console" || tab === "archived" ? null : loadPresetSummary(admin, game.id),
    ]);
    // Auctions (bids arriving) refresh every 2 seconds. Teams reloads every account, and Fees and
    // Archived rarely change, so they refresh every 10. The Host console tab isn't refreshed at all:
    // nothing on it changes by itself.
    const refreshSeconds = tab === "console" ? null : tab === "auctions" ? 2 : 10;
    return <AdminLive game={game} tab={tab} state={state} refreshSeconds={refreshSeconds} hostConsole={hostConsole} preset={preset} />;
}
