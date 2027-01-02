-- Benachrichtigungen fürs Tippspiel. Nach datenbank.sql im "SQL Editor" ausführen, mehrfaches Ausführen ist unschädlich.
-- Die Datenbank prüft jede Minute, wer was bekommen soll, und übergibt es der Edge Function "push" (push.js).

create table if not exists tipp.einstellung (name text primary key, wert text not null);
insert into tipp.einstellung values ('push_url', 'https://siesumtdkgnwnjylxzaf.supabase.co/functions/v1/push'),
  ('push_anon', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNpZXN1bXRka2dud25qeWx4emFmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3OTE3MjYsImV4cCI6MjExMzM2NzcyNn0.TepkF_1JtbGbeSjWBaLXdGuf4qyir62pKf08PYcLZoo'), -- öffentlicher anon-Schlüssel, darf jeder kennen
  ('push_zugang', encode(extensions.gen_random_bytes(32), 'hex')) on conflict do nothing;
create table if not exists tipp.geraet (
  id bigint generated always as identity primary key,
  benutzer bigint not null references tipp.benutzer on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  erstellt timestamptz not null default now()
);
create index if not exists geraet_benutzer on tipp.geraet (benutzer);
-- Was ein Gerät schon bekommen hat, damit nichts doppelt kommt
create table if not exists tipp.meldung (
  geraet bigint not null references tipp.geraet on delete cascade,
  art text not null,
  versuche int not null default 1,
  status int,
  primary key (geraet, art)
);
alter table tipp.spiel add column if not exists erfasst timestamptz not null default now();
alter table tipp.einstellung enable row level security;
alter table tipp.geraet enable row level security;
alter table tipp.meldung enable row level security;

create or replace function tipp.push_aufruf(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare st int; inhalt text; schl text := (select wert from tipp.einstellung where name = 'push_zugang');
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '20000');
  select h.status, h.content into st, inhalt from extensions.http(('POST',
    (select wert from tipp.einstellung where name = 'push_url'),
    array[extensions.http_header('x-zugang', schl), extensions.http_header('Authorization', 'Bearer ' ||
      (select wert from tipp.einstellung where name = 'push_anon'))],
    'application/json', p::text)::extensions.http_request) h;
  if st <> 200 then raise exception 'push antwortet mit %: %', st, left(inhalt, 200); end if;
  return inhalt::jsonb;
end $$;

-- Was ist gerade fällig?
create or replace function tipp.faellig() returns table (geraet bigint, art text, titel text, inhalt text)
language sql stable set search_path = '' as $$
  with f as (
    select g.id as geraet, 'start' as art, 'Benachrichtigungen sind an' as titel,
      'Du bekommst eine Erinnerung vor dem Tippschluss und einen Hinweis bei neuen Paarungen.' as inhalt
    from tipp.geraet g where g.erstellt > now() - interval '1 hour'
    union all
    -- 2 Stunden vor Tippschluss, nur wer noch nicht alles getippt hat
    select g.id, 'ende-' || extract(epoch from s.schluss)::bigint,
      'Tippschluss um ' || to_char(s.schluss at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr',
      'Dein Tipp fehlt noch: ' || string_agg(s.a || ' – ' || s.b, ', ' order by s.id)
    from tipp.geraet g join tipp.spiel s on s.schluss > now() and s.schluss <= now() + interval '2 hours'
    where not exists (select 1 from tipp.tipp t where t.benutzer = g.benutzer and t.spiel = s.id)
    group by g.id, s.schluss
    union all
    -- Neue Paarung, nachts erst ab 9 Uhr
    select g.id, 'neu-' || s.id, 'Neues Spiel zum Tippen',
      s.a || ' – ' || s.b || '. Tippschluss: ' || to_char(s.schluss at time zone 'Europe/Berlin', 'DD.MM., HH24:MI') || ' Uhr'
    from tipp.geraet g join tipp.spiel s on s.erfasst > g.erstellt and s.schluss > now() + interval '2 hours'
    where extract(hour from now() at time zone 'Europe/Berlin') between 9 and 21
      and not exists (select 1 from tipp.tipp t where t.benutzer = g.benutzer and t.spiel = s.id)
  )
  select f.* from f left join tipp.meldung m on m.geraet = f.geraet and m.art = f.art
  where m.geraet is null or (m.versuche < 3 and coalesce(m.status, 0) not between 200 and 299)
  limit 50
$$;

create or replace function tipp.melden() returns int
language plpgsql set search_path = '' as $$
declare n jsonb; erg jsonb; e jsonb;
begin
  if not pg_try_advisory_xact_lock(272727) then return 0; end if;
  select jsonb_agg(jsonb_build_object('id', g.id, 'art', f.art, 'titel', f.titel, 'text', f.inhalt,
    'endpoint', g.endpoint, 'p256dh', g.p256dh, 'auth', g.auth)) into n
    from tipp.faellig() f join tipp.geraet g on g.id = f.geraet;
  if n is null then return 0; end if;
  insert into tipp.meldung as m (geraet, art) select (x->>'id')::bigint, x->>'art' from jsonb_array_elements(n) x
    on conflict (geraet, art) do update set versuche = m.versuche + 1;
  begin
    erg := tipp.push_aufruf(jsonb_build_object('aktion', 'senden', 'nachrichten', n, 'schluessel', jsonb_build_object(
      'oeffentlich', (select wert from tipp.einstellung where name = 'push_oeffentlich'),
      'privat', (select wert from tipp.einstellung where name = 'push_privat'))));
  exception when others then
    raise warning 'Benachrichtigung fehlgeschlagen: %', sqlerrm;
    return -1;
  end;
  for e in select * from jsonb_array_elements(erg->'ergebnis') loop
    update tipp.meldung set status = (e->>'status')::int where geraet = (e->>'id')::bigint and art = e->>'art';
    -- Gerät hat die Benachrichtigungen abgestellt oder die App gelöscht
    if (e->>'status')::int in (404, 410) then delete from tipp.geraet where id = (e->>'id')::bigint; end if;
  end loop;
  return jsonb_array_length(n);
end $$;

create or replace function public.tipp_push_an(p_token text, p_endpoint text, p_p256dh text, p_auth text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u bigint := tipp.wer(p_token);
begin
  if u is null then return jsonb_build_object('fehler', 'Bitte melde dich neu an.', 'abgemeldet', true); end if;
  if coalesce(p_endpoint, '') !~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then
    return jsonb_build_object('fehler', 'Dieser Browser unterstützt die Benachrichtigungen nicht.');
  end if;
  -- Neu anlegen statt ändern: Ein Gerät gehört immer nur dem zuletzt angemeldeten Benutzer
  delete from tipp.geraet where endpoint = p_endpoint;
  insert into tipp.geraet (benutzer, endpoint, p256dh, auth) values (u, p_endpoint, p_p256dh, p_auth);
  delete from tipp.geraet where benutzer = u and id not in (select id from tipp.geraet where benutzer = u order by id desc limit 5);
  return '{"ok":true}';
end $$;

create or replace function public.tipp_push_aus(p_token text, p_endpoint text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from tipp.geraet where endpoint = p_endpoint and benutzer = tipp.wer(p_token);
  return '{"ok":true}';
end $$;

revoke all on all tables in schema tipp from public, anon, authenticated;
revoke execute on all functions in schema tipp from public, anon, authenticated;
revoke execute on function public.tipp_push_an(text, text, text, text), public.tipp_push_aus(text, text) from public, authenticated;
grant execute on function public.tipp_push_an(text, text, text, text), public.tipp_push_aus(text, text) to anon;

select cron.schedule('tippspiel-melden', '* * * * *', 'select tipp.melden()');

-- Danach: 1. Diese Prüfsumme in push.js bei ZUGANG eintragen und die Edge Function "push" veröffentlichen.
--         2. Einmal ausführen und den öffentlichen Schlüssel in index.html bei TIPP.push eintragen:
--   insert into tipp.einstellung select 'push_' || key, value from jsonb_each_text(tipp.push_aufruf('{"aktion":"schluessel"}'))
--     where not exists (select 1 from tipp.einstellung where name = 'push_privat');
--   select wert from tipp.einstellung where name = 'push_oeffentlich';
select encode(extensions.digest(wert, 'sha256'), 'hex') as pruefsumme from tipp.einstellung where name = 'push_zugang';
