begin;
create table if not exists private.arena_saves(
  slot text primary key, body text not null, revision uuid not null,
  expires timestamptz not null
);
alter table private.arena_saves enable row level security;
revoke all on private.arena_saves from public,anon,authenticated;
create index if not exists arena_saves_expiry on private.arena_saves(expires);
create or replace function public.arena_save(ticket text, payload text default null, expected uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare k text; item private.arena_saves; rev uuid;
begin
 if ticket is null or ticket !~ '^[0-9a-f]{64}$' then raise exception 'Invalid slot';end if;
 k:=encode(sha256(convert_to(ticket,'UTF8')),'hex');
 if payload is not null then
  if length(payload) not between 40 and 48000 or payload !~ '^[A-Za-z0-9+/=]+$' then raise exception 'Invalid save';end if;
  delete from private.arena_saves where slot in(select slot from private.arena_saves where expires<=now() limit 50) and expires<=now();
  insert into private.arena_saves as s values(k,payload,gen_random_uuid(),now()+interval '30 days')
  on conflict(slot) do update set body=excluded.body,revision=excluded.revision,expires=excluded.expires
  where s.revision=expected or s.expires<=now() returning revision into rev;
  if rev is null then return jsonb_build_object('conflict',true);end if;
  return jsonb_build_object('revision',rev);
 end if;
 select * into item from private.arena_saves where slot=k and expires>now();
 return jsonb_build_object('revision',item.revision,'payload',item.body);
end;$f$;
revoke all on function public.arena_save(text,text,uuid) from public;
grant execute on function public.arena_save(text,text,uuid) to anon;
notify pgrst,'reload schema';
commit;
select to_regprocedure('public.arena_save(text,text,uuid)') as save_api;
