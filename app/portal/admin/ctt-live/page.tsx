import { requireAdmin } from "@/lib/admin";
import { loadAdminState } from "@/lib/ctt-live/server";
import LiveRefresh from "../cp/LiveRefresh";
import AdminHub from "./AdminHub";

export const dynamic = "force-dynamic";
export const metadata = { title: "CTT Live — CQG Admin" };

// One tile per game or part of the tournament.
export default async function Page() {
    const { admin } = await requireAdmin();
    const state = await loadAdminState(admin, { gameId: null });
    return <AdminHub state={state} live={<LiveRefresh seconds={2} />} />;
}
