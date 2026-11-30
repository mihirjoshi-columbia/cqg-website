// Permanent test accounts. Each one can sign in to both portals and still receives email blasts,
// but it is left out of admin lists, CSV exports and counts, and can't delete itself. Leaving it
// out of event capacity is done in the database (migration 0025), so keep the two lists in step.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";

const TEST_ACCOUNT_EMAILS: readonly string[] = ["columbia.quant.group@gmail.com"];

export function isTestAccount(email: string | null | undefined): boolean {
    return TEST_ACCOUNT_EMAILS.includes((email ?? "").trim().toLowerCase());
}

// The CQG profile ids of the test accounts, for counts that are made inside the database.
export async function testProfileIds(client: SupabaseClient<Database>): Promise<string[]> {
    const { data } = await client
        .from("cqg_profiles")
        .select("id")
        .in("email", [...TEST_ACCOUNT_EMAILS])
        .overrideTypes<{ id: string }[], { merge: false }>();
    return (data ?? []).map((p) => p.id);
}
