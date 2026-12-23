-- Reimbursement requests from CQG members, the payment details on their profile, and the bank account
-- role that reviews them.
--
-- Nobody writes to these tables from the browser: there are no insert, update or delete policies, so
-- every write goes through a server action (lib/reimbursement-actions.ts) that checks who is asking,
-- then writes with the service role. People can read their own rows. Admins get no extra access: only
-- holders of the bank account role see other people's requests, through the review page.
--
-- Run after 0029_ctt_live_auction_clock.sql.

-- Who holds the bank account role. It is separate from cqg_profiles.tier so that admins can't grant it
-- from the site; change it here, in SQL.
create table if not exists cqg_bank_account_role (
  profile_id uuid primary key references cqg_profiles(id) on delete cascade,
  granted_at timestamptz not null default now()
);

create table if not exists cqg_payment_details (
  profile_id uuid primary key references cqg_profiles(id) on delete cascade,
  venmo text,
  zelle text,
  address_line1 text,
  address_line2 text,
  city text,
  state_region text,
  postal_code text,
  country text,
  updated_at timestamptz not null default now(),
  constraint cqg_payment_details_one_method check (
    venmo is not null or zelle is not null or address_line1 is not null
  ),
  constraint cqg_payment_details_whole_address check (
    address_line1 is null or (city is not null and country is not null)
  )
);

create table if not exists cqg_reimbursements (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references cqg_profiles(id) on delete cascade,
  purpose text not null check (char_length(purpose) between 1 and 300),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 1000000),
  file_path text not null unique,
  file_name text not null,
  status text not null default 'submitted' check (status in ('submitted', 'paid', 'declined', 'needs_info')),
  -- What the bank account role told the member with the current status.
  status_note text,
  status_changed_at timestamptz,
  status_changed_by uuid references cqg_profiles(id) on delete set null,
  submitted_at timestamptz not null default now(),
  -- Set when the member answers a "needs info" request. The status itself stays put until the bank
  -- account role changes it.
  member_updated_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists cqg_reimbursements_profile_idx on cqg_reimbursements (profile_id);

alter table cqg_bank_account_role enable row level security;
alter table cqg_payment_details enable row level security;
alter table cqg_reimbursements enable row level security;

drop policy if exists cqg_bank_account_role_select_own on cqg_bank_account_role;
create policy cqg_bank_account_role_select_own on cqg_bank_account_role
  for select using (profile_id = auth.uid());

drop policy if exists cqg_payment_details_select_own on cqg_payment_details;
create policy cqg_payment_details_select_own on cqg_payment_details
  for select using (profile_id = auth.uid());

drop policy if exists cqg_reimbursements_select_own on cqg_reimbursements;
create policy cqg_reimbursements_select_own on cqg_reimbursements
  for select using (profile_id = auth.uid());

-- Receipts go in the private "receipts" bucket from migration 0024, under cqg/<profile id>/.

insert into cqg_bank_account_role (profile_id)
select id from cqg_profiles where lower(email) in ('nip2106@columbia.edu', 'columbia.quant.group@gmail.com')
on conflict (profile_id) do nothing;
