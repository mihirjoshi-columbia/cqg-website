"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { insertRow, updateRow } from "@/lib/supabase/helpers";
import { parseCttApplicationExtras } from "@/lib/ctt-application";
import { removeReceiptFiles } from "@/lib/ctt-payout";
import { removeReimbursementFiles } from "@/lib/reimbursements";
import { isTestAccount } from "@/lib/test-accounts";
import { RESUME_MAX_BYTES, RESUME_MAX_LABEL, looksLikePdf } from "@/lib/resume-file";
import { GRAD_YEARS } from "@/lib/data/grad-years";
import type { CqgProfile, CqgSchool, CqgMembershipCycle, CttCycle } from "@/lib/supabase/types";

export async function logoutAction() {
    const supabase = await createClient();
    await supabase.auth.signOut();
    redirect("/portal/login");
}

const VALID_SCHOOLS: CqgSchool[] = ["CC", "SEAS", "Barnard", "GS", "GRAD"];
const VALID_GENDERS = ["Male", "Female", "Non-binary", "Prefer not to say"];

export interface ProfileUpdateState {
    error?: string;
    success?: boolean;
}

export async function updateProfileAction(
    _prev: ProfileUpdateState,
    formData: FormData
): Promise<ProfileUpdateState> {
    const name = String(formData.get("name") || "").trim();
    const school = String(formData.get("school") || "") as CqgSchool;
    const gradProgram = String(formData.get("grad_program") || "").trim();
    const year = String(formData.get("year") || "").trim();
    const major = String(formData.get("major") || "").trim();
    const gender = String(formData.get("gender") || "").trim();

    if (!name || !school || !year || !major || !gender) {
        return { error: "All fields are required." };
    }
    if (!VALID_SCHOOLS.includes(school)) {
        return { error: "Please choose a valid school." };
    }
    if (!GRAD_YEARS.includes(year)) {
        return { error: "Please choose a valid graduation term." };
    }
    if (!VALID_GENDERS.includes(gender)) {
        return { error: "Please choose a valid gender." };
    }
    if (school === "GRAD" && !gradProgram) {
        return { error: "Please tell us which graduate program you're in." };
    }

    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");

    const { error } = await updateRow(supabase, "cqg_profiles", user.id, {
        name,
        school,
        grad_program: school === "GRAD" ? gradProgram : null,
        year,
        major,
        gender,
    });

    if (error) {
        console.error("[dashboard] profile update failed:", error);
        return { error: "Could not update your profile. Please try again." };
    }

    revalidatePath("/portal/dashboard");
    return { success: true };
}

export interface ResumeUploadState {
    error?: string;
    success?: boolean;
}

export async function uploadResumeAction(
    _prev: ResumeUploadState,
    formData: FormData
): Promise<ResumeUploadState> {
    const file = formData.get("resume");
    if (!(file instanceof File) || file.size === 0) {
        return { error: "Please choose a file." };
    }
    if (!(await looksLikePdf(file))) {
        return { error: "Resumes must be a PDF." };
    }
    if (file.size > RESUME_MAX_BYTES) {
        return { error: `File must be under ${RESUME_MAX_LABEL}.` };
    }

    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");

    const path = `cqg/${user.id}/resume.pdf`;
    const { error: uploadError } = await supabase.storage
        .from("resumes")
        .upload(path, file, { upsert: true, contentType: "application/pdf" });

    if (uploadError) {
        console.error("[dashboard] resume upload failed:", uploadError);
        return { error: "Could not upload your resume. Please try again." };
    }

    const { error: updateError } = await updateRow(supabase, "cqg_profiles", user.id, {
        resume_path: path,
    });
    if (updateError) {
        console.error("[dashboard] resume_path update failed:", updateError);
        return { error: "Resume uploaded, but we couldn't save it to your profile. Try again." };
    }

    revalidatePath("/portal/dashboard");
    revalidatePath("/portal/complete-profile");
    return { success: true };
}

export async function getResumeUrlAction(): Promise<{ url?: string; error?: string }> {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");

    const { data: profile } = await supabase
        .from("cqg_profiles")
        .select("resume_path")
        .eq("id", user.id)
        .maybeSingle()
        .overrideTypes<{ resume_path: string | null }, { merge: false }>();

    if (!profile?.resume_path) {
        return { error: "No resume on file." };
    }

    const { data, error } = await supabase.storage
        .from("resumes")
        .createSignedUrl(profile.resume_path, 60);

    if (error || !data) {
        return { error: "Could not generate a link. Please try again." };
    }

    return { url: data.signedUrl };
}

export async function deleteAccountAction() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/portal/login");
    if (isTestAccount(user.email)) redirect("/portal/dashboard");

    const admin = createServiceRoleClient();
    // Best-effort — the account deletion below is what actually matters.
    await admin.storage.from("resumes").remove([`cqg/${user.id}/resume.pdf`]);
    await removeReceiptFiles(admin, user.id);
    await removeReimbursementFiles(admin, user.id);
    await admin.auth.admin.deleteUser(user.id);

    try {
        await supabase.auth.signOut();
    } catch {
        // session is already invalid once the underlying user is gone
    }

    redirect("/portal/login?accountDeleted=1");
}

const ACCOMPLISHMENT_WORD_LIMIT = 30;

function wordCount(text: string): number {
    return text.trim().split(/\s+/).filter(Boolean).length;
}

export async function applyForMembershipAction(formData: FormData) {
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

    if (!profile || profile.tier !== "general_body" || profile.school === "GRAD") {
        return; // not eligible — button shouldn't have been shown in the first place
    }

    const accomplishments = [1, 2, 3, 4, 5]
        .map((i) => String(formData.get(`accomplishment_${i}`) || "").trim())
        .filter(Boolean);

    if (accomplishments.length === 0) {
        return; // at least one is required; enforced client-side too
    }
    if (accomplishments.some((a) => wordCount(a) > ACCOMPLISHMENT_WORD_LIMIT)) {
        return; // over the word cap; enforced client-side too, bail quietly if bypassed
    }

    const now = new Date().toISOString();
    const { data: cycle } = await supabase
        .from("cqg_membership_cycles")
        .select("*")
        .lte("opens_at", now)
        .gte("closes_at", now)
        .order("opens_at", { ascending: false })
        .limit(1)
        .maybeSingle()
        .overrideTypes<CqgMembershipCycle, { merge: false }>();

    if (!cycle) {
        return; // no open cycle right now
    }

    const { error } = await insertRow(supabase, "cqg_membership_applications", {
        profile_id: user.id,
        cycle_id: cycle.id,
        accomplishments,
    });

    if (error) {
        console.error("[dashboard] membership application insert failed:", error);
    }

    revalidatePath("/portal/dashboard");
}

export async function applyForCttAction(formData: FormData) {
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

    // Internal Members and Senior Advisors can't apply while they hold that
    // tier — re-checked live against current tier, so stepping back to
    // general_body reopens eligibility automatically. Grad students are never
    // eligible, same as Internal Membership.
    if (
        !profile ||
        profile.tier === "member" ||
        profile.tier === "senior_advisor" ||
        profile.school === "GRAD"
    ) {
        return;
    }

    const now = new Date().toISOString();
    const { data: cycle } = await supabase
        .from("ctt_cycles")
        .select("*")
        .lte("opens_at", now)
        .gte("closes_at", now)
        .order("opens_at", { ascending: false })
        .limit(1)
        .maybeSingle()
        .overrideTypes<CttCycle, { merge: false }>();

    if (!cycle) {
        return; // no open cycle right now
    }

    const college = String(formData.get("college") || "").trim();
    const major = String(formData.get("major") || "").trim();
    const gradYear = String(formData.get("grad_year") || "").trim();
    const country = String(formData.get("country") || "").trim();
    const gender = String(formData.get("gender") || "").trim();
    const priorInternship = formData.get("prior_internship");
    const internshipLinedUp = formData.get("internship_lined_up");

    const extras = parseCttApplicationExtras(formData, false);

    if (!college || !major || !gradYear || !country || !gender || !priorInternship || !internshipLinedUp || !extras) {
        return; // required fields enforced client-side too; bail quietly if bypassed
    }

    const { error } = await insertRow(supabase, "ctt_applications", {
        cycle_id: cycle.id,
        applicant_type: "cqg_member",
        cqg_profile_id: user.id,
        ctt_profile_id: null,
        college,
        major,
        grad_year: gradYear,
        country,
        gender,
        prior_internship: priorInternship === "yes",
        internship_lined_up: internshipLinedUp === "yes",
        internship_location: extras.internshipLocation,
        travel_needed: extras.travelNeeded,
        lodging_needed: extras.lodgingNeeded,
    });

    if (error) {
        console.error("[dashboard] ctt application insert failed:", error);
    }

    revalidatePath("/portal/dashboard");
}
