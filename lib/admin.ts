import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import type { CqgProfile } from "@/lib/supabase/types";

// Re-verifies admin status server-side — used both by the admin layout (to
// gate the whole section) and independently inside every admin Server
// Action, since actions are directly callable and can't rely on the UI
// having hidden the button from a non-admin. Returns a service-role client
// for the actual privileged mutation: cqg_profiles' tier-change trigger only
// lets service_role through, by design (see supabase/migrations/0001 and
// 0003) — a plain admin session client would be blocked from changing
// someone else's tier the same as anyone else.
// cache(): the admin layout and the page both call this while rendering one request; the second call
// reuses the first's answer instead of asking Supabase again. Server Actions still check on every call.
export const requireAdmin = cache(async function requireAdmin() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");

    const { data: profile } = await supabase
        .from("cqg_profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<CqgProfile, { merge: false }>();

    if (!profile || profile.tier !== "admin") {
        redirect("/portal/dashboard");
    }

    if (!profile.resume_path) {
        redirect("/portal/complete-profile");
    }

    return { supabase, profile, admin: createServiceRoleClient() };
});
