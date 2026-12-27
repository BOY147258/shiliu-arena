-- Shiliu Arena 2.1 · apply in the project's SQL editor as the database owner.
-- No user is made an administrator automatically. Grant membership separately.
begin;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
create table if not exists private.arena_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table private.arena_admins enable row level security;
revoke all on private.arena_admins from public,anon,authenticated;

create or replace function private.arena_is_admin()
returns boolean language sql stable security definer set search_path=''
as $fn$
  select exists(select 1 from private.arena_admins a where a.user_id=(select auth.uid()));
$fn$;
revoke all on function private.arena_is_admin() from public,anon,authenticated;
grant execute on function private.arena_is_admin() to authenticated;

create table if not exists public.arena_events (
  event_id uuid primary key,
  visitor_id uuid not null,
  run_id uuid,
  occurred_at timestamptz not null,
  kind text not null check (kind in ('open','select','start','answer','heartbeat','finish')),
  mode text check (mode in ('classic','race','tactical','moba','daily','rush','advanced','wrong','task','duo')),
  play_mode text check (play_mode in ('classic','race','tactical','moba','rush','duo')),
  qid smallint check (qid between 0 and 2099),
  correct boolean,
  timed_out boolean,
  answer_ms integer check (answer_ms between 0 and 30000),
  active_ms integer check (active_ms between 0 and 86400000),
  duration_ms integer check (duration_ms between 0 and 86400000),
  outcome text check (outcome in ('win','loss','draw','complete')),
  correct_count smallint check (correct_count between 0 and 1100),
  total_count smallint check (total_count between 0 and 1100),
  check (kind='open' or mode is not null),
  check (kind in ('open','select') or run_id is not null),
  check (case when kind='answer' then qid is not null and correct is not null and timed_out is not null
      and not (correct and timed_out)
    else qid is null and correct is null and timed_out is null and answer_ms is null end),
  check (case when kind in ('heartbeat','finish') then active_ms is not null else active_ms is null end),
  check (case when kind='finish' then duration_ms is not null and outcome is not null and
        correct_count is not null and total_count is not null and correct_count<=total_count
    else duration_ms is null and outcome is null and correct_count is null and total_count is null end)
);
create index if not exists arena_events_time on public.arena_events(occurred_at);
alter table public.arena_events enable row level security;
revoke all on public.arena_events from public,anon,authenticated;
grant insert on public.arena_events to anon;
grant select on public.arena_events to authenticated;
drop policy if exists arena_submit on public.arena_events;
create policy arena_submit on public.arena_events for insert to anon
  with check (occurred_at between now()-interval '31 days' and now()+interval '1 day');
drop policy if exists arena_admin_read on public.arena_events;
create policy arena_admin_read on public.arena_events for select to authenticated
  using ((select private.arena_is_admin()));

create or replace function public.arena_report(days_back integer default null)
returns jsonb language plpgsql stable security invoker set search_path=''
as $fn$
declare output jsonb;
begin
  if not private.arena_is_admin() then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  if days_back is not null and (days_back<1 or days_back>3660) then
    raise exception 'Invalid date range' using errcode='22023';
  end if;
  with scope as materialized (
    select visitor_id,run_id,kind,mode,qid,correct,active_ms,
      (occurred_at at time zone 'Asia/Shanghai')::date as day
    from public.arena_events
    where days_back is null or occurred_at>=
      (((now() at time zone 'Asia/Shanghai')::date - (days_back-1))::timestamp at time zone 'Asia/Shanghai')
  ), people as (
    select visitor_id, coalesce(sum(active_ms),0) as played from scope group by visitor_id
  ), by_day as (
    select day,count(distinct visitor_id) as users,count(*) filter(where kind='open') as opens,
      coalesce(sum(active_ms),0) as active_ms from scope group by day
  ), by_mode as (
    select mode,count(distinct (visitor_id,run_id)) filter(where kind='start') as uses,
      count(*) filter(where kind='select') as clicks
    from scope where kind in ('select','start') group by mode
  ), mistakes as (
    select qid,count(*) filter(where not correct) as wrong,count(*) as attempts
    from scope where kind='answer' group by qid having bool_or(not correct)
    order by (count(*) filter(where not correct))::numeric/count(*) desc,count(*) desc,qid limit 20
  )
  select jsonb_build_object(
    'users',(select count(*) from people),
    'active_users',(select count(*) from people where played>0),
    'avg_ms',(select coalesce(round(avg(played)),0) from people where played>0),
    'opens',(select count(*) from scope where kind='open'),
    'runs',(select coalesce(sum(uses),0) from by_mode),
    'daily',coalesce((select jsonb_agg(d order by day) from by_day d),'[]'::jsonb),
    'modes',coalesce((select jsonb_agg(m order by uses desc,mode) from by_mode m),'[]'::jsonb),
    'hardest',coalesce((select jsonb_agg(q order by wrong::numeric/attempts desc,attempts desc,qid) from mistakes q),'[]'::jsonb)
  ) into output;
  return output;
end;
$fn$;
revoke all on function public.arena_report(integer) from public,anon,authenticated;
grant execute on function public.arena_report(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
