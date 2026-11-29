-- Contact and payout details for accepted CTT competitors (prize money and reimbursements), plus
-- the travel and lodging receipts of competitors who asked for travel help.
--
-- Competitors never write to these tables directly: there are no insert, update or delete policies,
-- so every write goes through a server action that checks who they are and that they're eligible,
-- then writes with the service role. They can read their own rows; admins can read all of them.
--
-- Run after 0023_event_promotion.sql.

create table if not exists ctt_payout_info (
  application_id uuid primary key references ctt_applications(id) on delete cascade,
  legal_name text not null,
  phone text not null,
  address_line1 text not null,
  address_line2 text,
  city text not null,
  -- Required by the form for US addresses only; some countries have neither.
  state_region text,
  postal_code text,
  country text not null,
  zelle text,
  venmo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ctt_receipts (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references ctt_applications(id) on delete cascade,
  category text not null check (category in ('travel', 'lodging')),
  amount_cents integer not null check (amount_cents > 0 and amount_cents <= 1000000),
  note text,
  file_path text not null unique,
  file_name text not null,
  uploaded_at timestamptz not null default now()
);

create index if not exists ctt_receipts_application_idx on ctt_receipts (application_id);

alter table ctt_payout_info enable row level security;
alter table ctt_receipts enable row level security;

drop policy if exists ctt_payout_info_select_own on ctt_payout_info;
create policy ctt_payout_info_select_own on ctt_payout_info for select using (
  exists (
    select 1 from ctt_applications a
    where a.id = ctt_payout_info.application_id
      and (a.cqg_profile_id = auth.uid() or a.ctt_profile_id = auth.uid())
  )
);

drop policy if exists ctt_payout_info_select_admin on ctt_payout_info;
create policy ctt_payout_info_select_admin on ctt_payout_info for select using (is_admin());

drop policy if exists ctt_receipts_select_own on ctt_receipts;
create policy ctt_receipts_select_own on ctt_receipts for select using (
  exists (
    select 1 from ctt_applications a
    where a.id = ctt_receipts.application_id
      and (a.cqg_profile_id = auth.uid() or a.ctt_profile_id = auth.uid())
  )
);

drop policy if exists ctt_receipts_select_admin on ctt_receipts;
create policy ctt_receipts_select_admin on ctt_receipts for select using (is_admin());

-- Private bucket with no storage policies: only the service role can read or write it, and people
-- open files through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 4194304, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
