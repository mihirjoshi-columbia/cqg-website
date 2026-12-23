import { redirect } from "next/navigation";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

// Whether the signed-in user holds the bank account role (migration 0030). Reads their own row through
// RLS. Any failure counts as "no".
export async function hasBankRole(client: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<boolean> {
    const { data, error } = await client
        .from("cqg_bank_account_role")
        .select("profile_id")
        .eq("profile_id", userId)
        .maybeSingle();
    if (error) console.error("[reimbursements] role lookup failed:", error);
    return Boolean(data);
}

// Gate for the review page and its actions. Being an admin isn't enough. Returns a service-role client,
// because no session can read other people's requests or change any of them.
export async function requireBankRole() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");
    if (!(await hasBankRole(supabase, user.id))) redirect("/portal/dashboard");
    return { userId: user.id, admin: createServiceRoleClient() };
}
