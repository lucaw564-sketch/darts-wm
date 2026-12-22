-- Tippspiel der Darts-WM-App: Datenbank für Supabase.
-- Einmal komplett im "SQL Editor" ausführen. Mehrfaches Ausführen ist unschädlich.
--
-- Grundsätze:
--  * Die Tabellen liegen im Schema "tipp", das von außen nicht erreichbar ist.
--    Die App darf nur die sechs Funktionen public.tipp_* aufrufen.
--  * Passwörter und Anmeldeschlüssel werden nur verschlüsselt (Hash) gespeichert.
--  * Den Tippschluss prüft die Datenbank, nicht die App. Fremde Tipps gibt sie erst danach heraus.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

create schema if not exists tipp;
revoke all on schema tipp from public;

create table if not exists tipp.benutzer (
  id bigint generated always as identity primary key,
  name text not null,
  passwort text not null,
  fehlversuche int not null default 0,
  gesperrt_bis timestamptz,
  erstellt timestamptz not null default now()
);
create unique index if not exists benutzer_name on tipp.benutzer (lower(name));

create table if not exists tipp.sitzung (
  schluessel text primary key,
  benutzer bigint not null references tipp.benutzer on delete cascade,
  erstellt timestamptz not null default now()
);
create index if not exists sitzung_benutzer on tipp.sitzung (benutzer);

-- schluss = Beginn der Session; leer, solange die PDC das Spiel nicht angesetzt hat
create table if not exists tipp.spiel (
  id text primary key,
  a text not null,
  b text not null,
  schluss timestamptz
);

create table if not exists tipp.tipp (
  benutzer bigint not null references tipp.benutzer on delete cascade,
  spiel text not null references tipp.spiel,
  x int not null,
  y int not null,
  geaendert timestamptz not null default now(),
  primary key (benutzer, spiel)
);

alter table tipp.benutzer enable row level security;
alter table tipp.sitzung enable row level security;
alter table tipp.spiel enable row level security;
alter table tipp.tipp enable row level security;

-- ---------- Spielplan übernehmen (läuft alle 5 Minuten von selbst) ----------

create or replace function tipp.uebernehmen(j jsonb) returns int
language plpgsql set search_path = '' as $$
declare k text; m jsonb; r int; s timestamptz; tag text; zeit text; n int := 0;
begin
  for k, m in select * from jsonb_each(j) loop
    continue when k !~ '^[2-6]-\d{1,2}$' or coalesce(m->>'a', '') = '' or coalesce(m->>'b', '') = '';
    r := split_part(k, '-', 1)::int;
    tag := case r when 5 then '2027-01-02' when 6 then '2027-01-03' else m->'ses'->>0 end;
    zeit := case when r = 5 then '20:30' when r = 6 then '21:00'
                 when m->'ses'->>1 = 'a' then '13:30' when m->'ses'->>1 = 'e' then '20:00' end;
    s := case when tag ~ '^\d{4}-\d\d-\d\d$' and zeit is not null
              then (tag || ' ' || zeit)::timestamp at time zone 'Europe/Berlin' end;
    -- Sobald die Paarung feststeht, ist das Spiel offen. Ohne genaue Ansetzung gilt als Tippschluss
    -- der früheste mögliche Beginn der Runde; kommt die Ansetzung später, rückt der Schluss nach hinten.
    -- Fehlt die Ansetzung nur vorübergehend, bleibt der schon bekannte Schluss stehen.
    if s is null then
      select t.schluss into s from tipp.spiel t where t.id = k;
      s := coalesce(s, (case r when 2 then '2026-12-27 13:30' when 3 then '2026-12-29 20:00'
                               when 4 then '2027-01-01 13:30' end)::timestamp at time zone 'Europe/Berlin');
    end if;
    -- Ein Spiel mit Ergebnis ist in jedem Fall geschlossen
    if m ? 'x' then s := least(coalesce(s, now()), now()); end if;
    insert into tipp.spiel as t (id, a, b, schluss) values (k, left(m->>'a', 60), left(m->>'b', 60), s)
    on conflict (id) do update set a = excluded.a, b = excluded.b,
      -- einmal geschlossen bleibt geschlossen
      schluss = case when t.schluss <= now() then t.schluss else coalesce(excluded.schluss, t.schluss) end;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function tipp.abgleich() returns int
language plpgsql set search_path = '' as $$
declare st int; inhalt text;
begin
  select h.status, h.content into st, inhalt from extensions.http_get(
    'https://lucaw564-sketch.github.io/darts-wm/data/results.json?t=' || floor(extract(epoch from now()))::text) h;
  if st <> 200 then return -1; end if;
  return tipp.uebernehmen(inhalt::jsonb -> 'matches');
end $$;

-- ---------- Hilfsfunktionen ----------

create or replace function tipp.wer(p_token text) returns bigint
language sql stable set search_path = '' as $$
  select benutzer from tipp.sitzung
  where schluessel = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;

create or replace function tipp.neue_sitzung(p_id bigint) returns text
language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into tipp.sitzung (schluessel, benutzer) values (encode(extensions.digest(t, 'sha256'), 'hex'), p_id);
  return t;
end $$;

-- ---------- Funktionen für die App ----------

create or replace function public.tipp_registrieren(p_name text, p_passwort text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'); neu bigint;
begin
  if n !~ '^[A-Za-z0-9ÄÖÜäöüß_.-]+( [A-Za-z0-9ÄÖÜäöüß_.-]+)*$' or length(n) not between 3 and 20 then
    return jsonb_build_object('fehler', 'Der Name braucht 3 bis 20 Zeichen: Buchstaben, Zahlen, Leerzeichen, Punkt oder Strich.');
  end if;
  if length(coalesce(p_passwort, '')) not between 6 and 50 then
    return jsonb_build_object('fehler', 'Das Passwort braucht 6 bis 50 Zeichen.');
  end if;
  -- Schutz vor automatischen Massenanmeldungen
  if (select count(*) from tipp.benutzer where erstellt > now() - interval '10 minutes') >= 40
     or (select count(*) from tipp.benutzer) >= 3000 then
    return jsonb_build_object('fehler', 'Gerade melden sich sehr viele an. Bitte versuche es in 10 Minuten noch einmal.');
  end if;
  insert into tipp.benutzer (name, passwort)
    values (n, extensions.crypt(p_passwort, extensions.gen_salt('bf', 8)))
    on conflict do nothing returning id into neu;
  if neu is null then return jsonb_build_object('fehler', 'Den Namen gibt es schon. Nimm einen anderen oder melde dich an.'); end if;
  return jsonb_build_object('token', tipp.neue_sitzung(neu), 'name', n);
end $$;

create or replace function public.tipp_anmelden(p_name text, p_passwort text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u tipp.benutzer;
begin
  select * into u from tipp.benutzer
    where lower(name) = lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')) for update;
  if u.id is null then return jsonb_build_object('fehler', 'Name oder Passwort stimmt nicht.'); end if;
  if u.gesperrt_bis > now() then
    return jsonb_build_object('fehler', 'Zu viele falsche Versuche. Bitte warte 10 Minuten.');
  end if;
  if u.passwort <> extensions.crypt(left(coalesce(p_passwort, ''), 50), u.passwort) then
    update tipp.benutzer set
      fehlversuche = case when u.fehlversuche >= 7 then 0 else u.fehlversuche + 1 end,
      gesperrt_bis = case when u.fehlversuche >= 7 then now() + interval '10 minutes' end
      where id = u.id;
    return jsonb_build_object('fehler', 'Name oder Passwort stimmt nicht.');
  end if;
  update tipp.benutzer set fehlversuche = 0, gesperrt_bis = null where id = u.id;
  return jsonb_build_object('token', tipp.neue_sitzung(u.id), 'name', u.name);
end $$;

create or replace function public.tipp_abmelden(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from tipp.sitzung where schluessel = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  return '{"ok":true}';
end $$;

create or replace function public.tipp_loeschen(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u bigint := tipp.wer(p_token);
begin
  if u is null then return jsonb_build_object('fehler', 'Bitte melde dich neu an.', 'abgemeldet', true); end if;
  delete from tipp.benutzer where id = u;
  return '{"ok":true}';
end $$;

create or replace function public.tipp_abgeben(p_token text, p_spiel text, p_x int, p_y int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u bigint := tipp.wer(p_token); s tipp.spiel; need int;
begin
  if u is null then return jsonb_build_object('fehler', 'Bitte melde dich neu an.', 'abgemeldet', true); end if;
  select * into s from tipp.spiel where id = p_spiel;
  if s.id is null or s.schluss is null then
    return jsonb_build_object('fehler', 'Dieses Spiel ist noch nicht zum Tippen frei.');
  end if;
  if clock_timestamp() >= s.schluss then return jsonb_build_object('fehler', 'Tippschluss: Die Session hat schon begonnen.'); end if;
  need := (array[4, 4, 5, 6, 7])[split_part(p_spiel, '-', 1)::int - 1];
  if p_x is null or p_y is null or greatest(p_x, p_y) <> need or least(p_x, p_y) not between 0 and need - 1 then
    return jsonb_build_object('fehler', 'Dieses Ergebnis ist nicht möglich.');
  end if;
  insert into tipp.tipp (benutzer, spiel, x, y) values (u, p_spiel, p_x, p_y)
    on conflict (benutzer, spiel) do update set x = excluded.x, y = excluded.y, geaendert = now();
  return '{"ok":true}';
end $$;

-- Alles für die Anzeige: Spiele mit Tippschluss, eigene Tipps, Teilnehmer, fremde Tipps nur nach Tippschluss
create or replace function public.tipp_stand(p_token text default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ich as (select tipp.wer(p_token) as id)
  select jsonb_build_object(
    'jetzt', now(),
    'ich', (select name from tipp.benutzer where id = (select id from ich)),
    'spiele', coalesce((select jsonb_object_agg(id, schluss) from tipp.spiel), '{}'),
    'meine', coalesce((select jsonb_object_agg(spiel, jsonb_build_array(x, y)) from tipp.tipp where benutzer = (select id from ich)), '{}'),
    'alle', coalesce((select jsonb_object_agg(u.name, coalesce(t.j, '{}'))
      from tipp.benutzer u left join (
        select t.benutzer, jsonb_object_agg(t.spiel, jsonb_build_array(t.x, t.y)) as j
        from tipp.tipp t join tipp.spiel s on s.id = t.spiel
        where s.schluss <= now() group by t.benutzer) t on t.benutzer = u.id), '{}'),
    -- Wer hat welche offenen Spiele schon getippt (ohne das Ergebnis zu verraten)
    'getippt', coalesce((select jsonb_object_agg(u.name, g.ids)
      from tipp.benutzer u join (
        select t.benutzer, jsonb_agg(t.spiel order by t.spiel) as ids
        from tipp.tipp t join tipp.spiel s on s.id = t.spiel
        where s.schluss > now() group by t.benutzer) g on g.benutzer = u.id), '{}'))
$$;

-- ---------- Rechte: von außen nur die sechs Funktionen ----------

revoke all on all tables in schema tipp from public, anon, authenticated;
revoke execute on all functions in schema tipp from public, anon, authenticated;
revoke usage on schema tipp from anon, authenticated;
revoke execute on function public.tipp_registrieren(text, text), public.tipp_anmelden(text, text), public.tipp_abmelden(text),
  public.tipp_loeschen(text), public.tipp_abgeben(text, text, int, int), public.tipp_stand(text) from public, authenticated;
grant execute on function public.tipp_registrieren(text, text), public.tipp_anmelden(text, text), public.tipp_abmelden(text),
  public.tipp_loeschen(text), public.tipp_abgeben(text, text, int, int), public.tipp_stand(text) to anon;

-- Spielplan jetzt einmal und danach alle 5 Minuten übernehmen
select cron.schedule('tippspiel-spielplan', '*/5 * * * *', 'select tipp.abgleich()');
select tipp.abgleich() as uebernommene_spiele;
