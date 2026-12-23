"use server";

// Server actions for member reimbursements. Who is asking always comes from the session, never from the
// form, and only the bank account role can change a status. Writes use the service role because nobody
// has write access to these tables (migration 0030).

import { revalidatePath } from "next/cache";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { insertRow, upsertRow } from "@/lib/supabase/helpers";
import { RECEIPT_MAX_BYTES, RECEIPT_MAX_LABEL, formatCents, parseAmountCents, sniffReceiptType } from "@/lib/ctt-payout";
import {
    OPEN_REQUEST_LIMIT,
    PURPOSE_MAX,
    REIMBURSEMENT_STATUSES,
    STATUS_NOTE_MAX,
    canRequestReimbursement,
    parsePaymentDetails,
    statusNeedsNote,
} from "@/lib/reimbursements";
import { hasBankRole, requireBankRole } from "@/lib/bank-role";
import { sendReimbursementRequestEmail, sendReimbursementStatusEmail } from "@/lib/email";
import type { CqgProfile, CqgReimbursement, Database } from "@/lib/supabase/types";

export interface ReimbursementActionState {
    error?: string;
    success?: string;
}

type AdminClient = ReturnType<typeof createServiceRoleClient>;

const SIGNED_OUT = "You've been signed out. Log in again to continue.";

async function currentProfile(): Promise<CqgProfile | null> {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data } = await supabase
        .from("cqg_profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<CqgProfile, { merge: false }>();
    return data;
}

function refreshPages() {
    revalidatePath("/portal/reimbursements");
    revalidatePath("/portal/reimbursements/review");
}

function parseRequest(formData: FormData): { purpose: string; amountCents: number } | { error: string } {
    const purpose = String(formData.get("purpose") || "").trim();
    if (!purpose) return { error: "Say what the purchase was for." };
    if (purpose.length > PURPOSE_MAX) return { error: `Keep the purpose under ${PURPOSE_MAX} characters.` };
    const amountCents = parseAmountCents(String(formData.get("amount") || ""));
    if (amountCents === null) return { error: "Enter the amount in US dollars, up to $10,000, for example 142.50." };
    return { purpose, amountCents };
}

async function storeReceipt(
    admin: AdminClient,
    profileId: string,
    file: File
): Promise<{ file_path: string; file_name: string } | { error: string }> {
    if (file.size > RECEIPT_MAX_BYTES) return { error: `Receipts must be under ${RECEIPT_MAX_LABEL}.` };
    const type = await sniffReceiptType(file);
    if (!type) return { error: "Receipts must be a PDF, JPG or PNG." };

    const path = `cqg/${profileId}/${crypto.randomUUID()}.${type.extension}`;
    const { error } = await admin.storage.from("receipts").upload(path, file, { contentType: type.contentType });
    if (error) {
        console.error("[reimbursements] receipt upload failed:", error);
        return { error: "Could not upload your receipt. Please try again." };
    }
    return { file_path: path, file_name: file.name.slice(-120) };
}

// Updates the request only if it still matches what the person was looking at. False if it didn't.
async function updateIfUnchanged(
    admin: AdminClient,
    id: string,
    match: Partial<CqgReimbursement>,
    values: Database["public"]["Tables"]["cqg_reimbursements"]["Update"]
): Promise<boolean> {
    // Cast for the same upstream typing bug as lib/supabase/helpers.ts.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (admin.from("cqg_reimbursements") as any)
        .update({ ...values, updated_at: new Date().toISOString() })
        .match({ ...match, id })
        .select("id");
    if (error) throw error;
    return data.length === 1;
}

// Emails everyone with the bank account role. The request is already saved, so a failed email is
// logged rather than shown to the member as an error.
async function emailBankRole(
    admin: AdminClient,
    member: CqgProfile,
    request: { purpose: string; amountCents: number },
    kind: "new" | "updated"
): Promise<void> {
    try {
        const { data: holders, error } = await admin
            .from("cqg_bank_account_role")
            .select("profile_id")
            .overrideTypes<{ profile_id: string }[], { merge: false }>();
        if (error) throw error;
        const { data: profiles, error: profileError } = await admin
            .from("cqg_profiles")
            .select("email")
            .in("id", (holders ?? []).map((h) => h.profile_id))
            .overrideTypes<{ email: string }[], { merge: false }>();
        if (profileError) throw profileError;
        if (!profiles?.length) console.error("[reimbursements] nobody holds the bank account role, so no email was sent");

        const results = await Promise.allSettled(
            (profiles ?? []).map((p) =>
                sendReimbursementRequestEmail(p.email, {
                    kind,
                    memberName: member.name,
                    memberEmail: member.email,
                    amount: formatCents(request.amountCents),
                    purpose: request.purpose,
                })
            )
        );
        for (const r of results) if (r.status === "rejected") console.error("[reimbursements] email failed:", r.reason);
    } catch (error) {
        console.error("[reimbursements] could not email the bank account role:", error);
    }
}

export async function savePaymentDetailsAction(
    _prev: ReimbursementActionState,
    formData: FormData
): Promise<ReimbursementActionState> {
    const profile = await currentProfile();
    if (!profile) return { error: SIGNED_OUT };
    if (!canRequestReimbursement(profile.tier)) return { error: "Payment details are for internal members." };

    const parsed = parsePaymentDetails(formData);
    if ("error" in parsed) return { error: parsed.error };

    const { error } = await upsertRow(createServiceRoleClient(), "cqg_payment_details", {
        profile_id: profile.id,
        ...parsed.values,
        updated_at: new Date().toISOString(),
    });
    if (error) {
        console.error("[reimbursements] payment details save failed:", error);
        return { error: "Could not save your payment details. Please try again." };
    }

    revalidatePath("/portal/dashboard");
    refreshPages();
    return { success: "Payment details saved." };
}

export async function submitReimbursementAction(
    _prev: ReimbursementActionState,
    formData: FormData
): Promise<ReimbursementActionState> {
    const profile = await currentProfile();
    if (!profile) return { error: SIGNED_OUT };
    if (!canRequestReimbursement(profile.tier)) return { error: "Reimbursements are for internal members." };

    const parsed = parseRequest(formData);
    if ("error" in parsed) return parsed;
    const file = formData.get("receipt");
    if (!(file instanceof File) || file.size === 0) return { error: "Please choose a receipt." };

    const admin = createServiceRoleClient();
    const { count, error: countError } = await admin
        .from("cqg_reimbursements")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", profile.id)
        .in("status", ["submitted", "needs_info"]);
    if (countError) {
        console.error("[reimbursements] count failed:", countError);
        return { error: "Could not submit your request. Please try again." };
    }
    if ((count ?? 0) >= OPEN_REQUEST_LIMIT) {
        return { error: `You already have ${OPEN_REQUEST_LIMIT} requests waiting. Wait for some to be reviewed first.` };
    }

    const stored = await storeReceipt(admin, profile.id, file);
    if ("error" in stored) return stored;

    const { error } = await insertRow(admin, "cqg_reimbursements", {
        profile_id: profile.id,
        purpose: parsed.purpose,
        amount_cents: parsed.amountCents,
        ...stored,
    });
    if (error) {
        console.error("[reimbursements] insert failed:", error);
        await admin.storage.from("receipts").remove([stored.file_path]);
        return { error: "Could not submit your request. Please try again." };
    }

    await emailBankRole(admin, profile, parsed, "new");
    refreshPages();
    return { success: "Request submitted." };
}

// The member's answer to "needs info": they can correct the request and swap the receipt. The status
// stays "needs info" until the bank account role changes it.
export async function answerReimbursementAction(
    _prev: ReimbursementActionState,
    formData: FormData
): Promise<ReimbursementActionState> {
    const profile = await currentProfile();
    if (!profile) return { error: SIGNED_OUT };

    const admin = createServiceRoleClient();
    const { data: request } = await admin
        .from("cqg_reimbursements")
        .select("*")
        .eq("id", String(formData.get("id") || ""))
        .eq("profile_id", profile.id)
        .maybeSingle()
        .overrideTypes<CqgReimbursement, { merge: false }>();
    if (!request) return { error: "We couldn't find that request." };
    if (request.status !== "needs_info") return { error: "This request can't be edited any more. Reload to see its status." };

    const parsed = parseRequest(formData);
    if ("error" in parsed) return parsed;

    const file = formData.get("receipt");
    let stored: { file_path: string; file_name: string } | null = null;
    if (file instanceof File && file.size > 0) {
        const result = await storeReceipt(admin, profile.id, file);
        if ("error" in result) return result;
        stored = result;
    }

    let saved = false;
    try {
        saved = await updateIfUnchanged(
            admin,
            request.id,
            { status: "needs_info", updated_at: request.updated_at },
            {
                purpose: parsed.purpose,
                amount_cents: parsed.amountCents,
                member_updated_at: new Date().toISOString(),
                ...(stored ?? {}),
            }
        );
    } catch (error) {
        console.error("[reimbursements] answer failed:", error);
    }
    if (!saved) {
        if (stored) await admin.storage.from("receipts").remove([stored.file_path]);
        return { error: "Could not save your changes. Reload the page and try again." };
    }
    if (stored) await admin.storage.from("receipts").remove([request.file_path]);

    await emailBankRole(admin, profile, parsed, "updated");
    refreshPages();
    return { success: "Changes sent." };
}

export async function setReimbursementStatusAction(
    _prev: ReimbursementActionState,
    formData: FormData
): Promise<ReimbursementActionState> {
    const { userId, admin } = await requireBankRole();

    const id = String(formData.get("id") || "");
    const seen = String(formData.get("updated_at") || "");
    const status = REIMBURSEMENT_STATUSES.find((s) => s.value === formData.get("status"));
    const note = String(formData.get("note") || "").trim();
    if (!status) return { error: "Choose a status." };
    if (note.length > STATUS_NOTE_MAX) return { error: `Keep the note under ${STATUS_NOTE_MAX} characters.` };
    if (!note && statusNeedsNote(status.value)) {
        return { error: status.value === "declined" ? "Say why it was declined." : "Say what you need from them." };
    }

    const { data: request } = await admin
        .from("cqg_reimbursements")
        .select("*")
        .eq("id", id)
        .maybeSingle()
        .overrideTypes<CqgReimbursement, { merge: false }>();
    if (!request) return { error: "We couldn't find that request." };
    if (request.status === status.value && (request.status_note ?? "") === note) {
        return { error: "Nothing has changed. Pick a new status or edit the note." };
    }

    try {
        const saved = await updateIfUnchanged(
            admin,
            id,
            { updated_at: seen },
            {
                status: status.value,
                status_note: note || null,
                status_changed_at: new Date().toISOString(),
                status_changed_by: userId,
            }
        );
        if (!saved) return { error: "This request changed since you opened the page. Reload and check it again." };
    } catch (error) {
        console.error("[reimbursements] status update failed:", error);
        return { error: "Could not save the status. Please try again." };
    }

    refreshPages();

    try {
        const { data: member } = await admin
            .from("cqg_profiles")
            .select("email,name")
            .eq("id", request.profile_id)
            .maybeSingle()
            .overrideTypes<{ email: string; name: string }, { merge: false }>();
        if (!member) throw new Error("member not found");
        await sendReimbursementStatusEmail(member.email, member.name, {
            status: status.value,
            note,
            amount: formatCents(request.amount_cents),
            purpose: request.purpose,
        });
    } catch (error) {
        console.error("[reimbursements] status email failed:", error);
        return { success: "Status saved, but the email to the member didn't send." };
    }
    return { success: "Status saved and the member was emailed." };
}

// A short-lived link to a receipt, for the person who submitted it or the bank account role.
export async function getReimbursementReceiptUrlAction(id: string): Promise<{ url?: string; error?: string }> {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: SIGNED_OUT };

    const admin = createServiceRoleClient();
    const { data: request } = await admin
        .from("cqg_reimbursements")
        .select("profile_id,file_path")
        .eq("id", id)
        .maybeSingle()
        .overrideTypes<{ profile_id: string; file_path: string }, { merge: false }>();
    if (!request || (request.profile_id !== user.id && !(await hasBankRole(supabase, user.id)))) {
        return { error: "We couldn't find that receipt." };
    }

    const { data, error } = await admin.storage.from("receipts").createSignedUrl(request.file_path, 60);
    if (error || !data) return { error: "Could not open the receipt. Please try again." };
    return { url: data.signedUrl };
}
