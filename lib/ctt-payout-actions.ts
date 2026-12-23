"use server";

// Server actions behind the payout form and receipt upload, used by both portals. The application is
// always looked up from the signed-in user, never taken from the request, and writes use the service
// role because competitors have no write access to these tables (migration 0024).

import { revalidatePath } from "next/cache";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { insertRow, upsertRow } from "@/lib/supabase/helpers";
import {
    RECEIPT_CATEGORIES,
    RECEIPT_LIMIT,
    RECEIPT_MAX_BYTES,
    RECEIPT_MAX_LABEL,
    canUploadReceipts,
    loadCttPayout,
    parseAmountCents,
    parsePayoutInfo,
    payoutDeadlineLabel,
    payoutFormOpen,
    sniffReceiptType,
    travelDeadlineLabel,
    travelUploadOpen,
} from "@/lib/ctt-payout";

export interface PayoutActionState {
    error?: string;
    success?: boolean;
}

const NOT_ELIGIBLE = "We couldn't find an accepted CTT application on this account. Try logging in again.";

async function currentPayout() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    return user ? loadCttPayout(supabase, user.id) : null;
}

function refreshDashboards() {
    revalidatePath("/portal/dashboard");
    revalidatePath("/ctt/apply/dashboard");
}

export async function savePayoutInfoAction(_prev: PayoutActionState, formData: FormData): Promise<PayoutActionState> {
    const payout = await currentPayout();
    if (!payout) return { error: NOT_ELIGIBLE };
    if (!payoutFormOpen(payout)) {
        return { error: `Payout details closed on ${payoutDeadlineLabel(payout)}. Email us if something needs to change.` };
    }

    const parsed = parsePayoutInfo(formData);
    if ("error" in parsed) return { error: parsed.error };

    const { error } = await upsertRow(createServiceRoleClient(), "ctt_payout_info", {
        application_id: payout.application.id,
        ...parsed.values,
        updated_at: new Date().toISOString(),
    });
    if (error) {
        console.error("[ctt payout] save failed:", error);
        return { error: "Could not save your details. Please try again." };
    }

    refreshDashboards();
    return { success: true };
}

export async function uploadReceiptAction(_prev: PayoutActionState, formData: FormData): Promise<PayoutActionState> {
    const payout = await currentPayout();
    if (!payout || !canUploadReceipts(payout.application)) return { error: NOT_ELIGIBLE };
    if (payout.receipts.length >= RECEIPT_LIMIT) {
        return { error: `You can upload up to ${RECEIPT_LIMIT} receipts. Email us if you need more.` };
    }

    const category = RECEIPT_CATEGORIES.find((c) => c.value === formData.get("category"))?.value;
    if (!category) return { error: "Choose travel or lodging." };
    if (category === "travel" && !travelUploadOpen(payout)) {
        return { error: `Travel receipts closed on ${travelDeadlineLabel(payout)}. You can still upload lodging receipts.` };
    }

    const amountCents = parseAmountCents(String(formData.get("amount") || ""));
    if (amountCents === null) return { error: "Enter the receipt amount in US dollars, for example 142.50." };

    const file = formData.get("receipt");
    if (!(file instanceof File) || file.size === 0) return { error: "Please choose a file." };
    if (file.size > RECEIPT_MAX_BYTES) return { error: `File must be under ${RECEIPT_MAX_LABEL}.` };
    const type = await sniffReceiptType(file);
    if (!type) return { error: "Receipts must be a PDF, JPG or PNG." };

    const admin = createServiceRoleClient();
    const path = `${payout.application.id}/${crypto.randomUUID()}.${type.extension}`;
    const { error: uploadError } = await admin.storage
        .from("receipts")
        .upload(path, file, { contentType: type.contentType });
    if (uploadError) {
        console.error("[ctt payout] receipt upload failed:", uploadError);
        return { error: "Could not upload your receipt. Please try again." };
    }

    const { error } = await insertRow(admin, "ctt_receipts", {
        application_id: payout.application.id,
        category,
        amount_cents: amountCents,
        note: String(formData.get("note") || "").trim().slice(0, 200) || null,
        file_path: path,
        file_name: file.name.slice(-120),
    });
    if (error) {
        console.error("[ctt payout] receipt insert failed:", error);
        await admin.storage.from("receipts").remove([path]);
        return { error: "Could not save your receipt. Please try again." };
    }

    refreshDashboards();
    return { success: true };
}

export async function deleteReceiptAction(receiptId: string): Promise<PayoutActionState> {
    const payout = await currentPayout();
    const receipt = payout?.receipts.find((r) => r.id === receiptId);
    if (!payout || !receipt) return { error: "We couldn't find that receipt." };
    if (receipt.category === "travel" && !travelUploadOpen(payout)) {
        return { error: "Travel receipts can't be removed after the deadline. Email us if something is wrong." };
    }

    const admin = createServiceRoleClient();
    const { error } = await admin.from("ctt_receipts").delete().eq("id", receipt.id);
    if (error) {
        console.error("[ctt payout] receipt delete failed:", error);
        return { error: "Could not remove that receipt. Please try again." };
    }
    await admin.storage.from("receipts").remove([receipt.file_path]);

    refreshDashboards();
    return { success: true };
}

export async function getOwnReceiptUrlAction(receiptId: string): Promise<{ url?: string; error?: string }> {
    const payout = await currentPayout();
    const receipt = payout?.receipts.find((r) => r.id === receiptId);
    if (!receipt) return { error: "We couldn't find that receipt." };

    const { data, error } = await createServiceRoleClient()
        .storage.from("receipts")
        .createSignedUrl(receipt.file_path, 60);
    if (error || !data) return { error: "Could not generate a link. Please try again." };
    return { url: data.signedUrl };
}
