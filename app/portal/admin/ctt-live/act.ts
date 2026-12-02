import type { ActionResult } from "@/lib/ctt-live/types";
import { cttLiveAdminAction } from "./actions";

// Calls the admin server action, turning a network failure into an error message.
export async function act(action: string, payload: Record<string, unknown> = {}): Promise<ActionResult> {
    try {
        return await cttLiveAdminAction(action, payload);
    } catch {
        return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
    }
}
