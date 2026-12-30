-- =====================================================================
-- BOTH: database setup
-- 1. Create your two users first (Authentication > Users > Add user).
-- 2. Put their names and the SAME emails in the two lines below.
-- 3. Paste this whole file into the SQL Editor and press Run.
-- It is safe to run again, for example to change a name.
-- =====================================================================
create schema if not exists private;
create table if not exists private.people (slot int primary key, name text not null, email text not null);

insert into private.people (slot, name, email) values
  (1, 'Alex', 'alex@example.com'),      -- <<< EDIT: person 1
  (2, 'Sam',  'sam@example.com')        -- <<< EDIT: person 2
on conflict (slot) do update set name = excluded.name, email = excluded.email;

-- ------------------- nothing below needs editing ----------------------

do $$
declare missing text;
begin
  select string_agg(p.email, ', ') into missing from private.people p
  where not exists (select 1 from auth.users u where lower(u.email) = lower(trim(p.email)));
  if missing is not null then
    raise exception 'No user found for: %. Add them in Authentication > Users, then run this again.', missing;
  end if;
end $$;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- Tables ----------
create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  slot int not null
);
delete from public.members m where not exists (
  select 1 from private.people p join auth.users u on lower(u.email) = lower(trim(p.email)) where u.id = m.user_id);
insert into public.members (user_id, name, slot)
  select u.id, p.name, p.slot from private.people p join auth.users u on lower(u.email) = lower(trim(p.email))
on conflict (user_id) do update set name = excluded.name, slot = excluded.slot;

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 300),
  notes text not null default '',
  due_date date,
  due_time time,
  assigned_to uuid references public.members(user_id) on delete set null,
  repeat text not null default 'none'
    check (repeat in ('none','daily','weekdays','weekly','fortnightly','monthly','yearly')),
  repeat_anchor date,
  remind_before int check (remind_before between 0 and 43200),   -- minutes before due; null = no reminder
  nag_minutes int check (nag_minutes between 5 and 43200),       -- "not done yet" interval; null = off
  done_at timestamptz,
  done_by uuid references public.members(user_id) on delete set null,
  next_id uuid references public.tasks(id) on delete set null,   -- the repeat created when this was ticked
  created_by uuid default auth.uid() references public.members(user_id) on delete set null,
  created_at timestamptz not null default now(),
  remind_at timestamptz,
  next_nag_at timestamptz
);
create index if not exists tasks_remind_idx on public.tasks (remind_at) where remind_at is not null;
create index if not exists tasks_nag_idx on public.tasks (next_nag_at) where next_nag_at is not null;

create table if not exists private.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.members(user_id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create table if not exists private.outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.members(user_id) on delete cascade,
  title text not null, body text not null
);
create table if not exists private.settings (
  id boolean primary key default true check (id),
  tz text not null default 'Europe/London',
  quiet_start time not null default '22:00',
  quiet_end time not null default '07:00',
  project_url text,
  cron_secret text not null default (gen_random_uuid()::text || gen_random_uuid()::text),
  vapid_public text,
  vapid_private text,
  last_tick timestamptz
);
insert into private.settings (id) values (true) on conflict do nothing;

-- ---------- Added in version 2: manual nudges and stats ----------
alter table public.tasks add column if not exists nudged_by uuid references public.members(user_id) on delete set null;
alter table public.tasks add column if not exists nudged_at timestamptz;
alter table public.tasks add column if not exists auto boolean not null default false;  -- made by a repeat, not typed in
update public.tasks set auto = true where not auto and id in (select next_id from public.tasks where next_id is not null);
alter table private.outbox add column if not exists tag text;
create table if not exists private.nudges (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.members(user_id) on delete cascade,
  task_id uuid not null,
  created_at timestamptz not null default now()
);

-- ---------- Added in version 4: notification wording that escalates ----------
alter table public.tasks add column if not exists nudge_count int not null default 0;  -- nudges ignored so far

-- Change any line here, or in Table Editor > private > messages. Blanks you can use:
-- {task} {due} {name} = who it's for, {from} = who sent it, {n} = nudge number.
-- level 1 to 4 = that nudge, 5 = fifth onwards. Several variants at one level take turns.
create table if not exists private.messages (
  kind text not null check (kind in ('reminder', 'auto', 'person')),
  level int not null check (level between 1 and 5),
  variant int not null,
  title text not null,
  body text not null,
  primary key (kind, level, variant)
);
insert into private.messages (kind, level, variant, title, body) values
  ('reminder', 1, 1, '{task}', 'As promised, here''s your reminder. {due}.'),
  ('reminder', 1, 2, '{task}', '{due}. You''ve got this.'),
  ('reminder', 1, 3, '{task}', 'Past you wanted present you to know about this. {due}.'),
  ('auto', 1, 1, 'Little nudge: {task}', 'No drama, just checking in. {due}.'),
  ('auto', 1, 2, 'Still to do: {task}', 'This one''s waiting for you. {due}.'),
  ('auto', 2, 1, 'Me again: {task}', 'Still not ticked off. {due}.'),
  ('auto', 2, 2, 'Psst: {task}', 'It hasn''t done itself. I checked. {due}.'),
  ('auto', 3, 1, 'Ahem: {task}', 'Third time asking. Not angry, just counting. {due}.'),
  ('auto', 3, 2, 'Feeling ignored: {task}', 'Three nudges now. It''s starting to take it personally. {due}.'),
  ('auto', 4, 1, 'Seriously, {name}: {task}', 'Four nudges. It''s not going anywhere and neither am I. {due}.'),
  ('auto', 4, 2, 'Still?! {task}', 'Four nudges. The other tasks are starting to talk. {due}.'),
  ('auto', 5, 1, 'Now this is embarrassing: {task}', '{n} nudges, {name}. {n}. {due}.'),
  ('auto', 5, 2, 'A saga: {task}', 'Nudge {n}. Historians will write about this one. {due}.'),
  ('auto', 5, 3, 'I''m begging you: {task}', 'Nudge {n}. Please. I have other notifications to send. {due}.'),
  ('auto', 5, 4, 'Lost all hope: {task}', 'Nudge {n}. Go on, prove it wrong. {due}.'),
  ('person', 1, 1, '{from} nudged you: {task}', 'A friendly one, for now. {due}.'),
  ('person', 2, 1, '{from} is asking: {task}', 'That''s nudge number two. Just saying. {due}.'),
  ('person', 3, 1, '{from} has noticed: {task}', 'Nudge three. Eyebrows are being raised. {due}.'),
  ('person', 4, 1, '{from} is tapping a foot: {task}', 'Nudge four. You can hear it from here. {due}.'),
  ('person', 5, 1, 'Now this is embarrassing: {task}', '{from} has had to step in. Nudge {n}. {due}.'),
  ('person', 5, 2, '{from} isn''t angry, just disappointed: {task}', 'Nudge {n}. We both know that''s worse. {due}.'),
  ('person', 5, 3, '{from} is telling everyone: {task}', 'Nudge {n}. Tick it off and we''ll never speak of it. {due}.')
on conflict do nothing;

-- ---------- Helpers ----------
create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where user_id = auth.uid()) $$;

create or replace function private.next_date(anchor date, rep text, after date) returns date
language plpgsql immutable set search_path = '' as $$
declare d date; n int := 1;
begin
  if rep = 'daily' then return after + 1; end if;
  if rep = 'weekdays' then
    d := after + 1;
    while extract(isodow from d) > 5 loop d := d + 1; end loop;
    return d;
  end if;
  if rep in ('weekly','fortnightly') then
    n := case rep when 'weekly' then 7 else 14 end;
    return anchor + n * (floor((after - anchor)::numeric / n)::int + 1);
  end if;
  loop
    d := (anchor + make_interval(months => n * case rep when 'monthly' then 1 else 12 end))::date;
    if d > after then return d; end if;
    n := n + 1;
  end loop;
end $$;

-- Works out when a task's reminders should fire whenever it is added or changed.
create or replace function private.schedule_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare zone text; due timestamptz; start_at timestamptz;
begin
  select tz into zone from private.settings;
  if new.due_date is null and (new.due_time is not null or new.repeat <> 'none') then
    new.due_date := (now() at time zone zone)::date;
  end if;
  if tg_op = 'INSERT' then
    new.repeat_anchor := coalesce(new.repeat_anchor, new.due_date);
  elsif new.due_date is distinct from old.due_date or new.repeat <> old.repeat then
    new.repeat_anchor := new.due_date;
  end if;

  if tg_op = 'UPDATE' and
     row(new.due_date, new.due_time, new.remind_before, new.nag_minutes, new.done_at)
     is not distinct from
     row(old.due_date, old.due_time, old.remind_before, old.nag_minutes, old.done_at) then
    return new;
  end if;

  new.remind_at := null;
  new.next_nag_at := null;
  new.nudge_count := 0;   -- done or rescheduled: all is forgiven
  if new.done_at is not null then return new; end if;

  -- Tasks with a day but no time count as due at 9am.
  due := (new.due_date + coalesce(new.due_time, time '09:00')) at time zone zone;
  if due is not null and new.remind_before is not null then
    new.remind_at := due - make_interval(mins => new.remind_before);
    if new.remind_at < now() - interval '1 minute' then new.remind_at := null; end if;
  end if;
  if new.nag_minutes is not null then
    start_at := greatest(coalesce(due, now()), now());
    if new.nag_minutes % 1440 = 0 then
      new.next_nag_at := ((start_at at time zone zone) + make_interval(days => new.nag_minutes / 1440)) at time zone zone;
    else
      new.next_nag_at := start_at + make_interval(mins => new.nag_minutes);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists schedule_task on public.tasks;
create trigger schedule_task before insert or update on public.tasks
  for each row execute function private.schedule_task();

-- ---------- Functions the app calls ----------
create or replace function public.set_done(p_id uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; today date; new_id uuid; nd date;
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  select * into t from public.tasks where id = p_id for update;
  if not found or (t.done_at is not null) = p_done then return; end if;
  if p_done then
    if t.repeat <> 'none' then
      select (now() at time zone tz)::date into today from private.settings;
      nd := private.next_date(coalesce(t.repeat_anchor, t.due_date), t.repeat, greatest(t.due_date, today));
      insert into public.tasks (title, notes, due_date, due_time, assigned_to, repeat, repeat_anchor, remind_before, nag_minutes, created_by, auto)
      values (t.title, t.notes, nd, t.due_time, t.assigned_to, t.repeat, t.repeat_anchor, t.remind_before, t.nag_minutes, t.created_by, true)
      returning id into new_id;
    end if;
    update public.tasks set done_at = now(), done_by = auth.uid(), next_id = new_id where id = p_id;
  else
    delete from public.tasks where id = t.next_id and done_at is null;
    update public.tasks set done_at = null, done_by = null, next_id = null where id = p_id;
  end if;
end $$;

create or replace function public.app_status(p_url text default null) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  if p_url ~ '^https://[a-z0-9-]+\.supabase\.co$' then
    update private.settings set project_url = p_url where project_url is distinct from p_url;
  end if;
  return (select json_build_object('vapid_public', vapid_public, 'last_tick', last_tick,
    'quiet_start', to_char(quiet_start, 'HH24:MI'), 'quiet_end', to_char(quiet_end, 'HH24:MI')) from private.settings);
end $$;

create or replace function public.set_quiet(p_start time, p_end time) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  update private.settings set quiet_start = p_start, quiet_end = p_end where id;
end $$;

create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  insert into private.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

create or replace function public.remove_push(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  delete from private.push_subscriptions where endpoint = p_endpoint;
end $$;

create or replace function public.send_test() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  insert into private.outbox (user_id, title, body) values (auth.uid(), 'Reminders are working', 'This is your test from Both.');
  perform private.call_sender();
end $$;

-- Sends one nudge now: to the assigned person, or to the other person if nobody is assigned.
create or replace function public.nudge_task(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.tasks; target uuid; me text; msg jsonb;
begin
  select name into me from public.members where user_id = auth.uid();
  if me is null then raise exception 'not allowed'; end if;
  select * into t from public.tasks where id = p_id and done_at is null for update;
  if not found then raise exception 'that task is already done or deleted'; end if;
  target := coalesce(t.assigned_to, (select user_id from public.members where user_id <> auth.uid() order by slot limit 1));
  if target is null or target = auth.uid() then raise exception 'that task is assigned to you'; end if;
  if t.nudged_by = auth.uid() and t.nudged_at > now() - interval '1 minute' then return 'recent'; end if;
  update public.tasks set nudged_by = auth.uid(), nudged_at = now() where id = p_id;
  insert into private.nudges (user_id, task_id) values (auth.uid(), p_id);
  if not exists (select 1 from private.push_subscriptions where user_id = target) then return 'no_phone'; end if;
  update public.tasks set nudge_count = nudge_count + 1 where id = p_id;
  select private.message('person', t.nudge_count + 1, t, me, tz) into msg from private.settings;
  insert into private.outbox (user_id, title, body, tag) values (target, msg->>'title', msg->>'body', p_id::text);
  perform private.call_sender();
  return 'sent';
end $$;

create or replace function public.stats() returns json
language plpgsql stable security definer set search_path = '' as $$
declare zone text; lt timestamp;
begin
  if not private.is_member() then raise exception 'not allowed'; end if;
  select tz into zone from private.settings;
  lt := now() at time zone zone;
  return (select json_agg(json_build_object('user_id', m.user_id, 'period', p.k,
    'added', (select count(*) from public.tasks where created_by = m.user_id and not auto and created_at >= p.since),
    'done', (select count(*) from public.tasks where done_by = m.user_id and done_at >= p.since),
    'nudges', (select count(*) from private.nudges where user_id = m.user_id and created_at >= p.since)))
  from public.members m cross join (values
    ('week', date_trunc('week', lt) at time zone zone),
    ('month', date_trunc('month', lt) at time zone zone),
    ('all', '-infinity'::timestamptz)) p(k, since));
end $$;

-- ---------- Functions only the reminder sender calls ----------
create or replace function private.subs(who uuid) returns json
language sql stable set search_path = '' as $$
  select coalesce(json_agg(json_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)), '[]'::json)
  from private.push_subscriptions where who is null or user_id = who
$$;

create or replace function private.due_text(t public.tasks, zone text) returns text
language sql stable set search_path = '' as $$
  select case
    when t.due_date is null then case when made = d then 'Added today' else 'On the list since ' || to_char(made, 'FMDD Mon') end
    when t.due_date = d then 'Due today'
    when t.due_date = d + 1 then 'Due tomorrow'
    when t.due_date = d - 1 then 'Was due yesterday'
    when t.due_date < d then 'Was due ' || to_char(t.due_date, 'FMDD Mon')
    else 'Due ' || to_char(t.due_date, 'FMDy FMDD Mon') end
    || case when t.due_date is not null and t.due_time is not null
         then ' at ' || replace(to_char(t.due_time, 'FMHH12:MIam'), ':00', '') else '' end
  from (select (now() at time zone zone)::date as d, (t.created_at at time zone zone)::date as made) x
$$;

-- Picks the wording for a notification and fills in the blanks.
create or replace function private.message(p_kind text, p_n int, t public.tasks, p_from text, zone text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare lvl int; c int; pick int; m private.messages; who text;
begin
  select max(level) into lvl from private.messages where kind = p_kind and level <= least(p_n, 5);
  select count(*) into c from private.messages where kind = p_kind and level = lvl;
  if c = 0 then return jsonb_build_object('title', t.title, 'body', private.due_text(t, zone)); end if;
  pick := case when p_n >= 5 then (p_n - 5) % c else (hashtext(t.id::text || lvl) & 2147483647) % c end;
  select * into m from private.messages where kind = p_kind and level = lvl order by variant limit 1 offset pick;
  select name into who from public.members where user_id = t.assigned_to;
  m.title := replace(replace(replace(replace(m.title, '{n}', p_n::text), '{name}', coalesce(who, 'you two')), '{from}', coalesce(p_from, 'Someone')), '{due}', private.due_text(t, zone));
  m.body := replace(replace(replace(replace(m.body, '{n}', p_n::text), '{name}', coalesce(who, 'you two')), '{from}', coalesce(p_from, 'Someone')), '{due}', private.due_text(t, zone));
  return jsonb_build_object('title', replace(m.title, '{task}', t.title), 'body', replace(m.body, '{task}', t.title));
end $$;

create or replace function public.push_tick(p_secret text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  s private.settings; t public.tasks; o private.outbox; out jsonb := '[]';
  lt timestamp; quiet boolean; nxt timestamptz; step interval; n int; phones json;
begin
  select * into s from private.settings;
  if p_secret is distinct from s.cron_secret then raise exception 'bad secret'; end if;
  update private.settings set last_tick = now() where id;
  if s.vapid_private is null then return json_build_object('need_keys', true); end if;

  lt := now() at time zone s.tz;
  quiet := case when s.quiet_start <= s.quiet_end
    then lt::time >= s.quiet_start and lt::time < s.quiet_end
    else lt::time >= s.quiet_start or lt::time < s.quiet_end end;

  for o in delete from private.outbox where id is not null returning * loop
    out := out || jsonb_build_object('title', o.title, 'body', o.body, 'tag', coalesce(o.tag, 'test'), 'subs', private.subs(o.user_id));
  end loop;

  for t in select * from public.tasks where done_at is null and (remind_at <= now() or next_nag_at <= now())
           for update skip locked loop
    nxt := t.next_nag_at;
    n := t.nudge_count;
    phones := private.subs(t.assigned_to);
    if t.next_nag_at <= now() then
      if quiet then       -- hold "not done" reminders until quiet hours end
        nxt := (lt::date + s.quiet_end + case when lt::time >= s.quiet_end then interval '1 day' else interval '0' end) at time zone s.tz;
      else                -- assigned: that person's phone. unassigned: both.
        if json_array_length(phones) > 0 then n := n + 1; end if;  -- can't ignore what never arrived
        out := out || (private.message('auto', greatest(n, 1), t, null, s.tz) || jsonb_build_object('tag', t.id, 'subs', phones));
        step := case when t.nag_minutes % 1440 = 0 then make_interval(days => t.nag_minutes / 1440)
                     else make_interval(mins => t.nag_minutes) end;
        while nxt <= now() loop nxt := ((nxt at time zone s.tz) + step) at time zone s.tz; end loop;
      end if;
    end if;
    if t.remind_at <= now() and (t.next_nag_at is null or t.next_nag_at > now() or quiet) then
      -- assigned: that person's phone. unassigned: both phones.
      out := out || (private.message('reminder', 1, t, null, s.tz) || jsonb_build_object('tag', t.id, 'subs', phones));
    end if;
    update public.tasks set next_nag_at = nxt, nudge_count = n,
      remind_at = case when remind_at <= now() then null else remind_at end where id = t.id;
  end loop;

  return json_build_object('public', s.vapid_public, 'private', s.vapid_private, 'subject', s.project_url, 'messages', out);
end $$;

create or replace function public.push_keys(p_secret text, p_public text, p_private text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.settings set vapid_public = p_public, vapid_private = p_private
  where cron_secret = p_secret and vapid_private is null;
end $$;

create or replace function public.push_gone(p_secret text, p_endpoints text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.settings where cron_secret = p_secret) then raise exception 'bad secret'; end if;
  delete from private.push_subscriptions where endpoint = any(p_endpoints);
end $$;

-- Runs every minute. Only calls the sender when there is something to send,
-- plus a check-in every 10 minutes so the app can show that it is alive.
create or replace function private.call_sender() returns void
language plpgsql security definer set search_path = '' as $$
declare s private.settings;
begin
  select * into s from private.settings;
  if s.project_url is null then return; end if;
  if s.vapid_private is null or s.last_tick is null or s.last_tick < now() - interval '10 minutes'
     or exists (select 1 from private.outbox)
     or exists (select 1 from public.tasks where done_at is null and (remind_at <= now() or next_nag_at <= now())) then
    perform net.http_post(
      url := s.project_url || '/functions/v1/send-reminders',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s.cron_secret),
      timeout_milliseconds := 10000);
  end if;
end $$;

-- ---------- Privacy: only your two accounts get in ----------
alter table public.members enable row level security;
alter table public.tasks enable row level security;
drop policy if exists "members read" on public.members;
create policy "members read" on public.members for select to authenticated using ((select private.is_member()));
drop policy if exists "members all" on public.tasks;
create policy "members all" on public.tasks for all to authenticated
  using ((select private.is_member())) with check ((select private.is_member()));

revoke all on public.members, public.tasks from anon, authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.tasks to authenticated;

revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.is_member() to authenticated;

revoke all on function public.set_done(uuid, boolean), public.app_status(text), public.set_quiet(time, time),
  public.save_push(text, text, text), public.remove_push(text), public.send_test(), public.nudge_task(uuid), public.stats(),
  public.push_tick(text), public.push_keys(text, text, text), public.push_gone(text, text[])
  from public, anon, authenticated;
grant execute on function public.set_done(uuid, boolean), public.app_status(text), public.set_quiet(time, time),
  public.save_push(text, text, text), public.remove_push(text), public.send_test(), public.nudge_task(uuid), public.stats() to authenticated;
grant execute on function public.push_tick(text), public.push_keys(text, text, text), public.push_gone(text, text[]) to service_role;

-- ---------- Live sync + the every-minute timer ----------
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tasks') then
    alter publication supabase_realtime add table public.tasks;
  end if;
end $$;
-- ---------- Added in version 3: shopping list ----------
create table if not exists public.shopping (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  added_by uuid default auth.uid() references public.members(user_id) on delete set null,
  created_at timestamptz not null default now(),
  got_at timestamptz,
  got_by uuid references public.members(user_id) on delete set null
);
alter table public.shopping enable row level security;
drop policy if exists "members all" on public.shopping;
create policy "members all" on public.shopping for all to authenticated
  using ((select private.is_member())) with check ((select private.is_member()));
revoke all on public.shopping from anon, authenticated;
grant select, insert, update, delete on public.shopping to authenticated;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shopping') then
    alter publication supabase_realtime add table public.shopping;
  end if;
end $$;

select cron.schedule('both-reminders', '* * * * *', 'select private.call_sender()');
select cron.schedule('both-cleanup', '15 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);

select 'All set. People: ' || string_agg(name, ' and ' order by slot) as result from public.members;
