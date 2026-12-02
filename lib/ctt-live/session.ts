// Who is looking at CTT Live. getClaims() verifies the session token locally when the project uses
// asymmetric signing keys, so the ~160 phones polling every 2 seconds don't each call the auth server.

import { createClient } from "@/lib/supabase/server";
import type { PortalKind } from "./types";

export async function cttLiveUserId(): Promise<string | null> {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const sub = data?.claims?.sub;
    return typeof sub === "string" ? sub : null;
}

// The signed-in person's name and which portal their account belongs to (for page headers).
export async function cttLiveViewer(): Promise<{ id: string; name: string; kind: PortalKind } | null> {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const id = typeof data?.claims?.sub === "string" ? data.claims.sub : null;
    if (!id) return null;
    const [cqg, ctt] = await Promise.all([
        supabase.from("cqg_profiles").select("name").eq("id", id).maybeSingle().overrideTypes<{ name: string }, { merge: false }>(),
        supabase.from("ctt_profiles").select("name").eq("id", id).maybeSingle().overrideTypes<{ name: string }, { merge: false }>(),
    ]);
    if (cqg.data) return { id, name: cqg.data.name, kind: "cqg" };
    if (ctt.data) return { id, name: ctt.data.name, kind: "ctt" };
    return { id, name: "", kind: "ctt" };
}
