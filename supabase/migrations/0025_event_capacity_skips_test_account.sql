-- The permanent test account (see lib/test-accounts.ts) can RSVP to events without taking up a
-- spot. Capacity checks and waitlist promotion all go through this count.
--
-- Run this whole file in the Supabase SQL editor.

create or replace function cqg_event_accepted_count(p_event_id uuid)
returns integer
language sql
stable
as $$
  select count(*)::integer from cqg_event_applications a
  where a.event_id = p_event_id
    and a.status = 'accepted'
    and not exists (
      select 1 from cqg_profiles p
      where p.id = a.profile_id and lower(p.email) = 'columbia.quant.group@gmail.com'
    );
$$;
