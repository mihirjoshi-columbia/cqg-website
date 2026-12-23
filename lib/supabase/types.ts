// Hand-written to match supabase/migrations/0001_init.sql. If the schema
// changes, update this alongside the migration (no live project to run
// `supabase gen types` against yet).

/** Mirrors Postgres jsonb, for columns the app round-trips as structured data. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type CqgTier = "general_body" | "member" | "senior_advisor" | "admin";
export type CqgSchool = "CC" | "SEAS" | "Barnard" | "GS" | "GRAD";
export type ApplicationStatus = "pending" | "approved" | "rejected";
// CTT applications also have an offer stage (migration 0014): pending -> offered ->
// accepted | declined | expired. "approved" is the older, direct-approval status.
// "waitlisted" (migration 0021) sits between pending and offered: not turned down, no offer yet.
export type CttApplicationStatus = ApplicationStatus | "waitlisted" | "offered" | "accepted" | "declined" | "expired";
export type EventApplicationStatus =
    | "pending"
    | "accepted"
    | "waitlisted"
    | "rejected"
    | "withdrawn";
export type CttApplicantType = "cqg_member" | "external";
export type BlastSegmentType = "cqg_tier" | "ctt_group" | "event_group";
export type BlastStatus = "draft" | "scheduled" | "sending" | "sent" | "failed";
export type BlastRecipientStatus = "pending" | "sent" | "failed";
export type ProfileKind = "cqg" | "ctt";

export interface CqgProfile {
    id: string;
    email: string;
    name: string;
    school: CqgSchool | null;
    grad_program: string | null;
    year: string;
    major: string;
    resume_path: string | null;
    tier: CqgTier;
    gender: string | null;
    resume_reminder_sent_at: string | null;
    created_at: string;
    updated_at: string;
}

export interface CqgMembershipCycle {
    id: string;
    label: string;
    opens_at: string;
    closes_at: string;
    created_by: string | null;
    created_at: string;
}

export interface CqgMembershipApplication {
    id: string;
    profile_id: string;
    cycle_id: string;
    status: ApplicationStatus;
    accomplishments: string[];
    submitted_at: string;
    decided_at: string | null;
    decided_by: string | null;
}

export interface CttProfile {
    id: string;
    email: string;
    name: string;
    resume_path: string | null;
    attestation: boolean;
    resume_reminder_sent_at: string | null;
    created_at: string;
    updated_at: string;
}

export interface CttCycle {
    id: string;
    label: string;
    opens_at: string;
    closes_at: string;
    created_by: string | null;
    created_at: string;
}

export interface CttApplication {
    id: string;
    cycle_id: string;
    status: CttApplicationStatus;
    applicant_type: CttApplicantType;
    cqg_profile_id: string | null;
    ctt_profile_id: string | null;
    college: string;
    major: string;
    grad_year: string;
    country: string;
    gender: string;
    prior_internship: boolean;
    internship_lined_up: boolean;
    internship_location: string | null;
    // Legacy combined answer from before travel and lodging were split.
    travel_housing_needed: boolean | null;
    travel_needed: boolean | null;
    lodging_needed: boolean | null;
    submitted_at: string;
    decided_at: string | null;
    decided_by: string | null;
    // Set when an offer is made: the applicant has until offer_expires_at (24 hours) to answer.
    offered_at: string | null;
    offer_expires_at: string | null;
    responded_at: string | null;
    // false for applications made on someone's behalf (migration 0015): they finish the questions from their dashboard.
    details_complete: boolean;
}

// Contact and payout details of an accepted competitor (migration 0024).
export interface CttPayoutInfo {
    application_id: string;
    legal_name: string;
    phone: string;
    address_line1: string;
    address_line2: string | null;
    city: string;
    state_region: string | null;
    postal_code: string | null;
    country: string;
    zelle: string | null;
    venmo: string | null;
    created_at: string;
    updated_at: string;
}

export type CttReceiptCategory = "travel" | "lodging";

export interface CttReceipt {
    id: string;
    application_id: string;
    category: CttReceiptCategory;
    amount_cents: number;
    note: string | null;
    file_path: string;
    file_name: string;
    uploaded_at: string;
}

// Member reimbursements (migration 0030). Everyone can read their own rows; all writes, and the bank
// account role's review page, use the service role after checking who is asking.
export type ReimbursementStatus = "submitted" | "paid" | "declined" | "needs_info";

export interface CqgBankAccountRole {
    profile_id: string;
    granted_at: string;
}

export interface CqgPaymentDetails {
    profile_id: string;
    venmo: string | null;
    zelle: string | null;
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state_region: string | null;
    postal_code: string | null;
    country: string | null;
    updated_at: string;
}

export interface CqgReimbursement {
    id: string;
    profile_id: string;
    purpose: string;
    amount_cents: number;
    file_path: string;
    file_name: string;
    status: ReimbursementStatus;
    status_note: string | null;
    status_changed_at: string | null;
    status_changed_by: string | null;
    submitted_at: string;
    // Set when the member answers a "needs info" request; their answer doesn't change the status.
    member_updated_at: string | null;
    updated_at: string;
}

// CTT Live (migration 0026). No RLS policies: only server code using the service role reads or
// writes these, after checking who is asking.
export type CttLiveRunKind = "test" | "competition";
export type CttLiveAuctionStatus = "draft" | "open" | "closed" | "published";

export interface CttLiveGame {
    id: string;
    slug: string;
    name: string;
    blurb: string;
    sort_order: number;
    created_at: string;
}

export interface CttLiveHostConsole {
    game_id: string;
    html: string;
    file_name: string;
    updated_at: string;
    updated_by: string | null;
    auction_preset: unknown; // 0029: {name, auctions} read from the page at upload, or null
}

export interface CttLiveBoard {
    run_id: string;
    board: Json;
    updated_at: string;
    updated_by: string | null;
}

export interface CttLiveRun {
    id: string;
    game_id: string;
    name: string;
    kind: CttLiveRunKind;
    status: "current" | "archived";
    created_at: string;
    created_by: string | null;
    archived_at: string | null;
    archived_by: string | null;
}

export interface CttLiveTeam {
    id: string;
    run_id: string;
    number: number;
    name: string;
    activated_at: string | null;
    created_at: string;
}

export interface CttLiveTeamMember {
    team_id: string;
    run_id: string;
    user_id: string;
    added_at: string;
    added_by: string | null;
}

export interface CttLiveAuction {
    id: string;
    run_id: string;
    title: string;
    description: string;
    winners: number;
    min_bid: number;
    max_bid: number;
    rank_messages: string[];
    board_key: string | null;
    duration_seconds: number | null; // 0029: countdown length; null = no countdown
    closes_at: string | null;
    paused_remaining_ms: number | null; // set while the countdown is paused
    auto_publish: boolean; // send rank_messages to the winners when the countdown ends
    status: CttLiveAuctionStatus;
    created_at: string;
    opened_at: string | null;
    closed_at: string | null;
    published_at: string | null;
}

export interface CttLiveBid {
    id: number;
    auction_id: string;
    team_id: string;
    amount: number;
    submitted_by: string | null;
    submitted_at: string;
    simulated: boolean;
}

export interface CttLiveAward {
    auction_id: string;
    team_id: string;
    rank: number;
    amount: number;
    message: string;
    published_at: string;
    edited_at: string | null;
    first_seen_at: string | null;
}

type PromoKeys = "promote_on_home" | "promo_banner_text" | "promo_button_label" | "promo_color" | "promo_audience" | "eligibility";
export type PromoColor = "pink" | "lime" | "sky";
export type EventEligibility = "all" | "undergraduate" | "graduate";

export interface CqgEvent {
    id: string;
    title: string;
    description: string;
    location: string;
    starts_at: string;
    ends_at: string | null;
    capacity: number | null;
    applications_locked: boolean;
    // true: anyone with a CQG account is confirmed on RSVP instead of waiting for review (migration 0022).
    instant_rsvp: boolean;
    // Homepage promotion + who may RSVP (migration 0023).
    promote_on_home: boolean;
    promo_banner_text: string | null;
    promo_button_label: string | null;
    promo_color: PromoColor;
    promo_audience: string | null;
    eligibility: EventEligibility;
    created_by: string | null;
    created_at: string;
}

export interface CqgEventApplication {
    id: string;
    event_id: string;
    profile_id: string;
    status: EventApplicationStatus;
    attended: boolean;
    attended_marked_at: string | null;
    attended_marked_by: string | null;
    applied_at: string;
    decided_at: string | null;
    decided_by: string | null;
}

export interface EmailBlast {
    id: string;
    subject: string;
    body_html: string;
    segment_type: BlastSegmentType;
    segment_params: Record<string, unknown>;
    scheduled_at: string | null;
    status: BlastStatus;
    created_by: string | null;
    created_at: string;
    sent_at: string | null;
}

export interface EmailBlastRecipient {
    id: string;
    blast_id: string;
    profile_kind: ProfileKind;
    profile_id: string;
    email: string;
    name: string;
    status: BlastRecipientStatus;
    sent_at: string | null;
    error: string | null;
}

export interface CqgGameContest {
    id: string;
    slug: string;
    game: string;
    /** Preset name inside that game (lib/game/dd/presets.ts). */
    preset: string;
    label: string;
    opens_at: string;
    /** Null means it never closes, which is what Distribution Desk uses. See 0019. */
    closes_at: string | null;
    leaderboard_visible_at: string;
    /** Null means unlimited, which is what Distribution Desk uses. See 0016. */
    attempts_allowed: number | null;
    created_at: string;
}

export interface CqgGameAttempt {
    id: string;
    contest_id: string;
    profile_id: string;
    /** 1-based, unique per (contest, profile). See migration 0015. */
    attempt_number: number;
    /** Set when the run is DEALT, so abandoning it burns the attempt. */
    started_at: string;
    completed_at: string | null;
    score: number | null;
    /** DdBreakdown from lib/game/dd/scoring.ts. */
    breakdown: Json | null;
    /** The player's quotes, so any score can be recomputed by replay. */
    quotes: Json | null;
}

/** One competitive programming event. Verdicts are browser-reported; see 0020. */
export interface CqgCpActivity {
    id: string;
    profile_id: string;
    kind: "started" | "accepted" | "wrong" | "runtime" | "timeout" | "compile";
    /** Null only for "started". */
    problem_id: string | null;
    language: "python" | "cpp" | null;
    failed_test: number | null;
    created_at: string;
}

export interface DdLeaderboardRow {
    rank: number;
    profile_id: string;
    name: string;
    /** Mean of this player's last five completed runs. See migration 0016. */
    score: number;
    /** How many runs that mean is taken over, at most five. */
    runs: number;
    completed_at: string;
}

export interface Database {
    __InternalSupabase: {
        PostgrestVersion: "13";
    };
    public: {
        Tables: {
            cqg_profiles: {
                Row: CqgProfile;
                Insert: Omit<CqgProfile, "created_at" | "updated_at" | "tier" | "resume_path" | "resume_reminder_sent_at"> &
                    Partial<Pick<CqgProfile, "tier" | "resume_path" | "resume_reminder_sent_at">>;
                Update: Partial<CqgProfile>;
                Relationships: [];
            };
            cqg_membership_cycles: {
                Row: CqgMembershipCycle;
                Insert: Omit<CqgMembershipCycle, "id" | "created_at">;
                Update: Partial<CqgMembershipCycle>;
                Relationships: [];
            };
            cqg_membership_applications: {
                Row: CqgMembershipApplication;
                Insert: Omit<
                    CqgMembershipApplication,
                    "id" | "status" | "submitted_at" | "decided_at" | "decided_by"
                >;
                Update: Partial<CqgMembershipApplication>;
                Relationships: [];
            };
            ctt_profiles: {
                Row: CttProfile;
                Insert: Omit<CttProfile, "created_at" | "updated_at" | "resume_path" | "resume_reminder_sent_at"> &
                    Partial<Pick<CttProfile, "resume_path" | "resume_reminder_sent_at">>;
                Update: Partial<CttProfile>;
                Relationships: [];
            };
            ctt_cycles: {
                Row: CttCycle;
                Insert: Omit<CttCycle, "id" | "created_at">;
                Update: Partial<CttCycle>;
                Relationships: [];
            };
            ctt_applications: {
                Row: CttApplication;
                Insert: Omit<
                    CttApplication,
                    | "id"
                    | "status"
                    | "submitted_at"
                    | "decided_at"
                    | "decided_by"
                    | "travel_housing_needed"
                    | "offered_at"
                    | "offer_expires_at"
                    | "responded_at"
                    | "details_complete"
                > & { travel_housing_needed?: boolean | null; details_complete?: boolean };
                Update: Partial<CttApplication>;
                Relationships: [];
            };
            ctt_payout_info: {
                Row: CttPayoutInfo;
                Insert: Omit<CttPayoutInfo, "created_at">;
                Update: Partial<CttPayoutInfo>;
                Relationships: [];
            };
            ctt_receipts: {
                Row: CttReceipt;
                Insert: Omit<CttReceipt, "id" | "uploaded_at">;
                Update: Partial<CttReceipt>;
                Relationships: [];
            };
            cqg_bank_account_role: {
                Row: CqgBankAccountRole;
                // granted in SQL only
                Insert: Record<string, never>;
                Update: Record<string, never>;
                Relationships: [];
            };
            cqg_payment_details: {
                Row: CqgPaymentDetails;
                Insert: CqgPaymentDetails;
                Update: Partial<CqgPaymentDetails>;
                Relationships: [];
            };
            cqg_reimbursements: {
                Row: CqgReimbursement;
                Insert: Pick<CqgReimbursement, "profile_id" | "purpose" | "amount_cents" | "file_path" | "file_name">;
                Update: Partial<Omit<CqgReimbursement, "id" | "profile_id">>;
                Relationships: [];
            };
            ctt_live_games: {
                Row: CttLiveGame;
                Insert: Pick<CttLiveGame, "slug" | "name"> & Partial<Pick<CttLiveGame, "blurb" | "sort_order">>;
                Update: Partial<CttLiveGame>;
                Relationships: [];
            };
            ctt_live_host_consoles: {
                Row: CttLiveHostConsole;
                Insert: Pick<CttLiveHostConsole, "game_id" | "html" | "file_name"> & Partial<Pick<CttLiveHostConsole, "updated_at" | "updated_by" | "auction_preset">>;
                Update: Partial<Omit<CttLiveHostConsole, "game_id">>;
                Relationships: [];
            };
            ctt_live_boards: {
                Row: CttLiveBoard;
                Insert: Pick<CttLiveBoard, "run_id" | "board"> & Partial<Pick<CttLiveBoard, "updated_at" | "updated_by">>;
                Update: Partial<Omit<CttLiveBoard, "run_id">>;
                Relationships: [];
            };
            ctt_live_runs: {
                Row: CttLiveRun;
                Insert: Pick<CttLiveRun, "game_id" | "name" | "kind"> & Partial<Pick<CttLiveRun, "created_by">>;
                Update: Partial<CttLiveRun>;
                Relationships: [];
            };
            ctt_live_teams: {
                Row: CttLiveTeam;
                Insert: Pick<CttLiveTeam, "run_id" | "number" | "name"> & Partial<Pick<CttLiveTeam, "activated_at">>;
                Update: Partial<CttLiveTeam>;
                Relationships: [];
            };
            ctt_live_team_members: {
                Row: CttLiveTeamMember;
                // writes go through ctt_live_add_members (deletes are direct)
                Insert: Record<string, never>;
                Update: Record<string, never>;
                Relationships: [];
            };
            ctt_live_auctions: {
                Row: CttLiveAuction;
                Insert: Pick<CttLiveAuction, "run_id" | "title" | "description" | "winners" | "min_bid" | "max_bid" | "rank_messages"> &
                    Partial<Pick<CttLiveAuction, "status" | "opened_at" | "board_key" | "duration_seconds" | "auto_publish">>;
                Update: Partial<CttLiveAuction>;
                Relationships: [];
            };
            ctt_live_bids: {
                Row: CttLiveBid;
                Insert: Pick<CttLiveBid, "auction_id" | "team_id" | "amount"> & Partial<Pick<CttLiveBid, "submitted_by" | "submitted_at" | "simulated">>;
                Update: Record<string, never>;
                Relationships: [];
            };
            ctt_live_awards: {
                Row: CttLiveAward;
                // written by ctt_live_publish_results; admins may edit the message
                Insert: Record<string, never>;
                Update: Partial<Pick<CttLiveAward, "message" | "edited_at">>;
                Relationships: [];
            };
            cqg_events: {
                Row: CqgEvent;
                Insert: Omit<CqgEvent, "id" | "created_at" | "applications_locked" | "instant_rsvp" | PromoKeys> &
                    Partial<Pick<CqgEvent, "applications_locked" | "instant_rsvp" | PromoKeys>>;
                Update: Partial<CqgEvent>;
                Relationships: [];
            };
            cqg_event_applications: {
                Row: CqgEventApplication;
                // writes go through the cqg_event_* RPC functions only
                Insert: Record<string, never>;
                Update: Record<string, never>;
                Relationships: [];
            };
            email_blasts: {
                Row: EmailBlast;
                Insert: Omit<
                    EmailBlast,
                    "id" | "status" | "created_at" | "sent_at"
                > &
                    Partial<Pick<EmailBlast, "status">>;
                Update: Partial<EmailBlast>;
                Relationships: [];
            };
            cqg_game_contests: {
                Row: CqgGameContest;
                Insert: Omit<CqgGameContest, "id" | "game" | "attempts_allowed" | "created_at"> &
                    Partial<Pick<CqgGameContest, "id" | "game" | "attempts_allowed">>;
                Update: Partial<CqgGameContest>;
                Relationships: [];
            };
            cqg_game_attempts: {
                Row: CqgGameAttempt;
                Insert: {
                    id?: string;
                    contest_id: string;
                    profile_id: string;
                    attempt_number?: number;
                    started_at?: string;
                    completed_at?: string | null;
                    score?: number | null;
                    breakdown?: Json | null;
                    quotes?: Json | null;
                };
                Update: Partial<CqgGameAttempt>;
                Relationships: [];
            };
            cqg_cp_activity: {
                Row: CqgCpActivity;
                Insert: Omit<CqgCpActivity, "id" | "created_at" | "problem_id" | "language" | "failed_test"> &
                    Partial<Pick<CqgCpActivity, "problem_id" | "language" | "failed_test">>;
                Update: Partial<CqgCpActivity>;
                Relationships: [];
            };
            email_blast_recipients: {
                Row: EmailBlastRecipient;
                Insert: Omit<EmailBlastRecipient, "id" | "status" | "sent_at" | "error"> &
                    Partial<Pick<EmailBlastRecipient, "status" | "sent_at" | "error">>;
                Update: Partial<EmailBlastRecipient>;
                Relationships: [];
            };
        };
        Views: Record<never, never>;
        Functions: {
            cqg_event_apply: {
                Args: { p_event_id: string };
                Returns: CqgEventApplication;
            };
            cqg_event_withdraw: {
                Args: { p_application_id: string };
                Returns: undefined;
            };
            cqg_event_decide: {
                Args: { p_application_id: string; p_approve: boolean };
                Returns: undefined;
            };
            dd_leaderboard: {
                Args: { p_slug: string };
                Returns: DdLeaderboardRow[];
            };
            cqg_event_set_attendance: {
                Args: { p_application_id: string; p_attended: boolean };
                Returns: undefined;
            };
            complete_ctt_application: {
                Args: {
                    p_application_id: string;
                    p_college: string;
                    p_major: string;
                    p_grad_year: string;
                    p_country: string;
                    p_gender: string;
                    p_prior_internship: boolean;
                    p_internship_lined_up: boolean;
                    p_internship_location: string | null;
                    p_travel_needed: boolean | null;
                    p_lodging_needed: boolean | null;
                    p_attestation: boolean;
                };
                Returns: undefined;
            };
            ctt_live_add_members: {
                Args: { p_team_id: string; p_user_ids: string[]; p_added_by: string | null };
                Returns: number;
            };
            ctt_live_submit_bid: {
                Args: { p_auction_id: string; p_user_id: string; p_amount: number };
                Returns: CttLiveBid;
            };
            ctt_live_close_auction: {
                Args: { p_auction_id: string };
                Returns: undefined;
            };
            ctt_live_auction_clock: {
                Args: { p_auction_id: string; p_action: string; p_seconds: number | null };
                Returns: Json;
            };
            ctt_live_finish_due: {
                Args: { p_run_id: string };
                Returns: number;
            };
            ctt_live_publish_results: {
                Args: { p_auction_id: string; p_messages: Record<string, string> };
                Returns: number;
            };
            ctt_live_hub: {
                Args: { p_user_id: string };
                Returns: Json;
            };
            ctt_live_competitor_view: {
                Args: { p_user_id: string; p_slug: string };
                Returns: Json;
            };
            ctt_live_competitor_view_v2: {
                Args: { p_user_id: string; p_slug: string; p_board_since: number | null };
                Returns: Json;
            };
            respond_ctt_offer: {
                Args: { p_application_id: string; p_accept: boolean };
                Returns: string;
            };
        };
    };
}
