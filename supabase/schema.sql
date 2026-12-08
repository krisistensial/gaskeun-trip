-- ============================================================================
-- GASKEUN! — Supabase Free-Tier Cloud Sync Schema, PIN RPC, & `trip-assets` Bucket
-- Idempotent & safe to re-run: paste into Supabase SQL Editor and click "Run".
-- Compatible with both legacy JWT `anon` keys and new `sb_publishable_...` keys.
-- ============================================================================

create table if not exists public.shared_trips (
  trip_code text primary key,
  edit_pin_hash text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

-- Explicit schema & table grants for public clients (`anon` / `authenticated` / `sb_publishable_...`)
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.shared_trips to anon, authenticated;

-- Enable Row Level Security (RLS)
alter table public.shared_trips enable row level security;

-- Complete idempotent RLS policies for `shared_trips`
drop policy if exists "Allow public read by trip_code" on public.shared_trips;
create policy "Allow public read by trip_code"
  on public.shared_trips
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Allow public insert shared_trips" on public.shared_trips;
create policy "Allow public insert shared_trips"
  on public.shared_trips
  for insert
  to anon, authenticated
  with check (length(trim(trip_code)) >= 3);

drop policy if exists "Allow public update shared_trips" on public.shared_trips;
create policy "Allow public update shared_trips"
  on public.shared_trips
  for update
  to anon, authenticated
  using (true)
  with check (length(trim(trip_code)) >= 3);

-- Automatic Cloud Time-Machine: stores the last 40 pre-mutation snapshots per trip_code
create table if not exists public.shared_trips_history (
  id bigserial primary key,
  trip_code text not null,
  revision bigint not null default 0,
  payload jsonb not null,
  actor_name text,
  action_summary text,
  saved_at timestamptz not null default now()
);

create index if not exists idx_shared_trips_history_code_saved
  on public.shared_trips_history (trip_code, saved_at desc, id desc);

grant select on public.shared_trips_history to anon, authenticated;

alter table public.shared_trips_history enable row level security;

drop policy if exists "Allow public read shared_trips_history" on public.shared_trips_history;
create policy "Allow public read shared_trips_history"
  on public.shared_trips_history
  for select
  to anon, authenticated
  using (true);

-- Server-side PIN-verified upsert RPC (primary write path) with monotonic `revision` guard
-- and automatic pre-overwrite snapshot archival into `public.shared_trips_history`.
create or replace function public.create_or_mutate_trip(
  p_code text,
  p_pin_hash text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(p_code));
  v_existing_hash text;
  v_existing_payload jsonb;
  v_existing_rev bigint := 0;
  v_incoming_rev bigint := 0;
  v_force_restore boolean := false;
  v_clean_payload jsonb;
  v_now timestamptz := now();
  v_prev_core jsonb;
  v_next_core jsonb;
  v_prev_actor text;
  v_prev_action text;
begin
  if length(v_code) < 3 then
    raise exception 'Invalid trip_code';
  end if;

  select edit_pin_hash, payload
    into v_existing_hash, v_existing_payload
  from public.shared_trips
  where upper(trim(trip_code)) = v_code
  for update;

  v_force_restore := coalesce((p_payload->>'forceRestore')::boolean, false);
  v_clean_payload := p_payload - 'forceRestore';

  if (v_clean_payload->>'revision') ~ '^\d+$' then
    v_incoming_rev := (v_clean_payload->>'revision')::bigint;
  end if;

  if v_existing_hash is null then
    if v_incoming_rev < 1 then
      v_incoming_rev := 1;
      v_clean_payload := jsonb_set(v_clean_payload, '{revision}', to_jsonb(v_incoming_rev), true);
    end if;

    insert into public.shared_trips (trip_code, edit_pin_hash, payload, updated_at)
    values (v_code, p_pin_hash, v_clean_payload, v_now);
  else
    if v_existing_hash <> p_pin_hash then
      raise exception 'Invalid crew edit PIN';
    end if;

    if (v_existing_payload->>'revision') ~ '^\d+$' then
      v_existing_rev := (v_existing_payload->>'revision')::bigint;
    end if;

    if not v_force_restore then
      -- Once a trip tracks monotonic revisions (v_existing_rev > 0), strictly reject
      -- stale or unversioned clients (such as an outdated cached origin sending revision = 0).
      if v_existing_rev > 0 and v_incoming_rev <= v_existing_rev then
        raise exception 'STALE_REVISION: cloud revision % is newer than incoming %', v_existing_rev, v_incoming_rev;
      end if;
    end if;

    if v_incoming_rev <= v_existing_rev then
      v_incoming_rev := v_existing_rev + 1;
      v_clean_payload := jsonb_set(v_clean_payload, '{revision}', to_jsonb(v_incoming_rev), true);
    end if;

    -- Archive previous snapshot before overwriting whenever real trip data changes
    -- (ignores silent chat delivery/read receipt churn so all 40 history slots stay valuable)
    v_prev_core := v_existing_payload - 'chatDeliveryReceipts' - 'chatReadReceipts' - 'updatedAt' - 'revision';
    v_next_core := v_clean_payload - 'chatDeliveryReceipts' - 'chatReadReceipts' - 'updatedAt' - 'revision';

    if v_force_restore or (v_prev_core is distinct from v_next_core) then
      v_prev_actor := coalesce(v_existing_payload->'editLog'->0->>'actorName', 'Crew');
      v_prev_action := coalesce(v_existing_payload->'editLog'->0->>'action', 'Saved snapshot');

      insert into public.shared_trips_history (
        trip_code,
        revision,
        payload,
        actor_name,
        action_summary,
        saved_at
      )
      values (
        v_code,
        v_existing_rev,
        v_existing_payload,
        v_prev_actor,
        v_prev_action,
        v_now
      );

      delete from public.shared_trips_history
      where trip_code = v_code
        and id not in (
          select id
          from public.shared_trips_history
          where trip_code = v_code
          order by saved_at desc, id desc
          limit 40
        );
    end if;

    update public.shared_trips
    set payload = v_clean_payload,
        updated_at = v_now
    where upper(trim(trip_code)) = v_code;
  end if;

  return jsonb_build_object(
    'ok', true,
    'trip_code', v_code,
    'revision', v_incoming_rev,
    'updated_at', v_now
  );
end;
$$;

grant execute on function public.create_or_mutate_trip(text, text, jsonb) to anon, authenticated;

-- Lightweight metadata-only RPC for Host `Restore Points` (avoids downloading 40 full JSON payloads)
create or replace function public.list_trip_snapshots(
  p_code text,
  p_limit int default 30
)
returns table (
  id bigint,
  trip_code text,
  revision bigint,
  actor_name text,
  action_summary text,
  saved_at timestamptz,
  tx_count int,
  ideas_count int,
  stops_count int,
  members_count int
)
language sql
security definer
set search_path = public
as $$
  select
    h.id,
    h.trip_code,
    h.revision,
    h.actor_name,
    h.action_summary,
    h.saved_at,
    coalesce(jsonb_array_length(case when jsonb_typeof(h.payload->'transactions') = 'array' then h.payload->'transactions' else '[]'::jsonb end), 0)::int as tx_count,
    coalesce(jsonb_array_length(case when jsonb_typeof(h.payload->'contentIdeas') = 'array' then h.payload->'contentIdeas' else '[]'::jsonb end), 0)::int as ideas_count,
    coalesce(jsonb_array_length(case when jsonb_typeof(h.payload->'itinerary') = 'array' then h.payload->'itinerary' else '[]'::jsonb end), 0)::int as stops_count,
    coalesce(jsonb_array_length(case when jsonb_typeof(h.payload->'members') = 'array' then h.payload->'members' else '[]'::jsonb end), 0)::int as members_count
  from public.shared_trips_history h
  where upper(trim(h.trip_code)) = upper(trim(p_code))
  order by h.saved_at desc, h.id desc
  limit greatest(1, least(coalesce(p_limit, 30), 40));
$$;

grant execute on function public.list_trip_snapshots(text, int) to anon, authenticated;

-- Initialize monotonic `revision` on existing trips that do not have one yet
update public.shared_trips
set payload = jsonb_set(payload, '{revision}', '1'::jsonb, true)
where not (payload ? 'revision');

-- Enable Supabase Realtime (`postgres_changes`) on `public.shared_trips` idempotently
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'shared_trips'
     ) then
    alter publication supabase_realtime add table public.shared_trips;
  end if;
end $$;

-- ============================================================================
-- Public Storage Bucket: `trip-assets`
-- Stores UI assets (hero cover, plan/stay/train photos, avatars, idea covers)
-- so Google Drive remains 100% clean for `Album → Photos`.
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('trip-assets', 'trip-assets', true)
on conflict (id) do update
  set public = true;

drop policy if exists "Allow public read trip-assets" on storage.objects;
create policy "Allow public read trip-assets"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'trip-assets');

drop policy if exists "Allow public upload trip-assets" on storage.objects;
create policy "Allow public upload trip-assets"
  on storage.objects
  for insert
  to anon, authenticated
  with check (bucket_id = 'trip-assets');

drop policy if exists "Allow public update trip-assets" on storage.objects;
create policy "Allow public update trip-assets"
  on storage.objects
  for update
  to anon, authenticated
  using (bucket_id = 'trip-assets')
  with check (bucket_id = 'trip-assets');

drop policy if exists "Allow public delete trip-assets" on storage.objects;
create policy "Allow public delete trip-assets"
  on storage.objects
  for delete
  to anon, authenticated
  using (bucket_id = 'trip-assets');

-- ============================================================================
-- Lightweight Crew Chat Table (`trip_messages`)
-- Text & Stickers + Emoji Reactions only (Zero media, zero calls/VC)
-- ============================================================================

create table if not exists public.trip_messages (
  id text primary key,
  trip_code text not null,
  sender_id text not null,
  sender_name text not null,
  kind text not null default 'text' check (kind in ('text', 'sticker')),
  text text not null default '',
  sticker_id text,
  sticker_url text,
  reply_to jsonb,
  reactions jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.trip_messages add column if not exists sticker_url text;

create index if not exists idx_trip_messages_code_created
  on public.trip_messages (trip_code, created_at desc);

grant select, insert, update on public.trip_messages to anon, authenticated, service_role;

alter table public.trip_messages enable row level security;

drop policy if exists "Allow public read trip_messages" on public.trip_messages;
create policy "Allow public read trip_messages"
  on public.trip_messages
  for select
  to anon, authenticated
  using (length(trim(trip_code)) >= 3);

drop policy if exists "Allow public insert trip_messages" on public.trip_messages;
create policy "Allow public insert trip_messages"
  on public.trip_messages
  for insert
  to anon, authenticated
  with check (length(trim(trip_code)) >= 3 and kind in ('text', 'sticker'));

drop policy if exists "Allow public update trip_messages" on public.trip_messages;
create policy "Allow public update trip_messages"
  on public.trip_messages
  for update
  to anon, authenticated
  using (length(trim(trip_code)) >= 3)
  with check (length(trim(trip_code)) >= 3);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'trip_messages'
     ) then
    alter publication supabase_realtime add table public.trip_messages;
  end if;
end $$;

-- ============================================================================
-- Background Web Push Subscriptions (`trip_push_subscriptions`)
-- Stores per-device PushManager endpoints (VAPID) so OS notifications arrive
-- even when the PWA is minimized, backgrounded, or closed.
-- ============================================================================

create table if not exists public.trip_push_subscriptions (
  endpoint text primary key,
  trip_code text not null,
  member_id text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_trip_push_subs_trip_code
  on public.trip_push_subscriptions (trip_code);

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.trip_push_subscriptions to anon, authenticated, service_role;

alter table public.trip_push_subscriptions enable row level security;

drop policy if exists "Allow public read trip_push_subscriptions" on public.trip_push_subscriptions;
create policy "Allow public read trip_push_subscriptions"
  on public.trip_push_subscriptions
  for select
  to anon, authenticated
  using (length(trim(trip_code)) >= 3);

drop policy if exists "Allow public insert trip_push_subscriptions" on public.trip_push_subscriptions;
create policy "Allow public insert trip_push_subscriptions"
  on public.trip_push_subscriptions
  for insert
  to anon, authenticated
  with check (length(trim(trip_code)) >= 3 and length(trim(endpoint)) >= 10);

drop policy if exists "Allow public update trip_push_subscriptions" on public.trip_push_subscriptions;
create policy "Allow public update trip_push_subscriptions"
  on public.trip_push_subscriptions
  for update
  to anon, authenticated
  using (length(trim(trip_code)) >= 3)
  with check (length(trim(trip_code)) >= 3 and length(trim(endpoint)) >= 10);

drop policy if exists "Allow public delete trip_push_subscriptions" on public.trip_push_subscriptions;
create policy "Allow public delete trip_push_subscriptions"
  on public.trip_push_subscriptions
  for delete
  to anon, authenticated
  using (length(trim(endpoint)) >= 10);

notify pgrst, 'reload schema';
