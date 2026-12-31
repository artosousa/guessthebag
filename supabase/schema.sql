-- =====================================================================
-- Guess how many: database schema
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Admins
-- ---------------------------------------------------------------------
create table public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- RLS on, no policies: the table is invisible through the public API.
alter table public.admins enable row level security;

-- SECURITY DEFINER lets the function read public.admins even though the
-- caller cannot. search_path = '' forces fully qualified names, which
-- stops anyone from shadowing a table with their own object.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a where a.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- 2. Rounds (one per week)
-- ---------------------------------------------------------------------
create table public.rounds (
  id              bigint generated always as identity primary key,
  title           text        not null check (char_length(title) between 1 and 80),
  prize           text        not null check (char_length(prize) between 1 and 200),
  photo_url       text,
  closes_at       timestamptz not null,
  status          text        not null default 'open'
                  check (status in ('open', 'closed', 'revealed')),
  revealed_count  int         check (revealed_count between 1 and 100),
  winner_guess_id bigint,
  created_at      timestamptz not null default now()
);

-- A partial unique index: at most one row may have status = 'open'.
create unique index rounds_single_open
  on public.rounds (status)
  where status = 'open';

-- ---------------------------------------------------------------------
-- 3. Secret answers, kept apart so the public can never select them
-- ---------------------------------------------------------------------
create table public.round_secrets (
  round_id bigint primary key references public.rounds (id) on delete cascade,
  answer   int    not null check (answer between 1 and 100)
);

-- ---------------------------------------------------------------------
-- 4. Guesses
-- ---------------------------------------------------------------------
create table public.guesses (
  id         bigint generated always as identity primary key,
  round_id   bigint      not null references public.rounds (id) on delete cascade,
  first_name text        not null check (char_length(first_name) between 1 and 40),
  email      text        not null check (
               email = lower(email)
               and char_length(email) <= 254
               and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
             ),
  number     int         not null check (number between 1 and 100),
  created_at timestamptz not null default now(),

  -- The two game rules, enforced by the database itself:
  constraint guesses_unique_number unique (round_id, number),  -- no repeat numbers
  constraint guesses_unique_email  unique (round_id, email)    -- one guess per person
);

alter table public.rounds
  add constraint rounds_winner_fk
  foreign key (winner_guess_id) references public.guesses (id) on delete set null;

-- ---------------------------------------------------------------------
-- 5. Row-level security
-- ---------------------------------------------------------------------
alter table public.rounds        enable row level security;
alter table public.round_secrets enable row level security;
alter table public.guesses       enable row level security;

-- Anyone may read rounds (they hold nothing secret).
create policy "Rounds are public"
  on public.rounds for select
  to anon, authenticated
  using (true);

-- Wrapping is_admin() in a sub-select lets Postgres evaluate it once
-- per statement instead of once per row.
create policy "Admins insert rounds"
  on public.rounds for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "Admins update rounds"
  on public.rounds for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Admins delete rounds"
  on public.rounds for delete
  to authenticated
  using ((select public.is_admin()));

create policy "Admins manage secrets"
  on public.round_secrets for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- Guesses: admins can read and delete. Nobody inserts through the API;
-- inserts go through reserve_guess(), called by the Netlify Function.
create policy "Admins read guesses"
  on public.guesses for select
  to authenticated
  using ((select public.is_admin()));

create policy "Admins delete guesses"
  on public.guesses for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- 6. Functions (RPC)
-- ---------------------------------------------------------------------

-- 6a. Reserve a number. Called only by the Netlify Function (service role).
create or replace function public.reserve_guess(
  p_round_id   bigint,
  p_first_name text,
  p_email      text,
  p_number     int
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_round      public.rounds%rowtype;
  v_constraint text;
begin
  select * into v_round from public.rounds where id = p_round_id;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'round_not_found');
  end if;

  if v_round.status <> 'open' or now() >= v_round.closes_at then
    return jsonb_build_object('ok', false, 'code', 'round_closed');
  end if;

  insert into public.guesses (round_id, first_name, email, number)
  values (p_round_id, btrim(p_first_name), lower(btrim(p_email)), p_number);

  return jsonb_build_object('ok', true, 'number', p_number);

exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'guesses_unique_number' then
      return jsonb_build_object('ok', false, 'code', 'number_taken');
    end if;
    return jsonb_build_object('ok', false, 'code', 'email_used');
  when check_violation then
    return jsonb_build_object('ok', false, 'code', 'invalid_input');
end;
$$;

-- 6b. The public board: numbers and first names only, never emails.
create or replace function public.get_board(p_round_id bigint)
returns table (number int, first_name text, is_winner boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select g.number,
         g.first_name,
         coalesce(g.id = r.winner_guess_id, false) as is_winner
  from public.guesses g
  join public.rounds r on r.id = g.round_id
  where g.round_id = p_round_id
  order by g.number;
$$;

-- 6c. Past results for the winners page.
create or replace function public.get_past_rounds()
returns table (
  round_id          bigint,
  title             text,
  prize             text,
  photo_url         text,
  revealed_count    int,
  closes_at         timestamptz,
  winner_first_name text,
  winner_number     int,
  entries           bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.title,
         r.prize,
         r.photo_url,
         r.revealed_count,
         r.closes_at,
         w.first_name,
         w.number,
         (select count(*) from public.guesses g where g.round_id = r.id)
  from public.rounds r
  left join public.guesses w on w.id = r.winner_guess_id
  where r.status = 'revealed'
  order by r.closes_at desc;
$$;

-- 6d. Create a round and its secret in one transaction (admin only).
create or replace function public.create_round(
  p_title     text,
  p_prize     text,
  p_closes_at timestamptz,
  p_answer    int,
  p_photo_url text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if not public.is_admin() then
    raise exception 'Only admins can create rounds' using errcode = '42501';
  end if;

  if exists (select 1 from public.rounds where status = 'open') then
    raise exception 'Close the current round before starting a new one';
  end if;

  if p_closes_at <= now() then
    raise exception 'The closing time must be in the future';
  end if;

  insert into public.rounds (title, prize, closes_at, photo_url)
  values (btrim(p_title), btrim(p_prize), p_closes_at, p_photo_url)
  returning id into v_id;

  insert into public.round_secrets (round_id, answer)
  values (v_id, p_answer);

  return v_id;
end;
$$;

-- 6e. Reveal (admin only): closest WITHOUT going over wins. If every guess
--     went over, the closest guess wins anyway. No winner only if nobody guessed.
create or replace function public.reveal_round(p_round_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_answer int;
  v_winner public.guesses%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can reveal rounds' using errcode = '42501';
  end if;

  select s.answer into v_answer
  from public.round_secrets s
  where s.round_id = p_round_id;

  if v_answer is null then
    raise exception 'Round % has no secret count', p_round_id;
  end if;

  -- Guesses at or under the count come first, closest first. If there are
  -- none, the lowest guess over the count is the closest. Numbers are unique
  -- per round, so there is never a tie.
  select g.* into v_winner
  from public.guesses g
  where g.round_id = p_round_id
  order by (g.number > v_answer), abs(g.number - v_answer)
  limit 1;

  update public.rounds
     set status          = 'revealed',
         revealed_count  = v_answer,
         winner_guess_id = v_winner.id
   where id = p_round_id;

  return jsonb_build_object(
    'answer', v_answer,
    'winner', case
                when v_winner.id is null then null
                else jsonb_build_object(
                  'first_name', v_winner.first_name,
                  'email',      v_winner.email,
                  'number',     v_winner.number
                )
              end
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Function permissions
-- Supabase grants EXECUTE on new public functions to anon and
-- authenticated by default, so revoke explicitly.
-- ---------------------------------------------------------------------
revoke execute on function public.reserve_guess(bigint, text, text, int) from public, anon, authenticated;
grant  execute on function public.reserve_guess(bigint, text, text, int) to service_role;

revoke execute on function public.create_round(text, text, timestamptz, int, text) from public, anon;
grant  execute on function public.create_round(text, text, timestamptz, int, text) to authenticated;

revoke execute on function public.reveal_round(bigint) from public, anon;
grant  execute on function public.reveal_round(bigint) to authenticated;

grant execute on function public.get_board(bigint)  to anon, authenticated;
grant execute on function public.get_past_rounds()  to anon, authenticated;
grant execute on function public.is_admin()         to anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Table privileges
-- New Supabase projects don't grant table access to anon or
-- authenticated automatically. RLS still decides which rows each role
-- sees; these grants only let the roles reach the tables at all.
-- anon gets rounds only: secrets and guesses are refused outright.
-- Safe to run more than once.
-- ---------------------------------------------------------------------
grant select on public.rounds to anon, authenticated;
grant insert, update, delete on public.rounds to authenticated;
grant select, insert, update, delete on public.round_secrets to authenticated;
grant select, delete on public.guesses to authenticated;

-- ---------------------------------------------------------------------
-- 9. Storage bucket for the weekly bag photo
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bag-photos', 'bag-photos', true, 10485760,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "Admins upload bag photos"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'bag-photos' and (select public.is_admin()));

-- Storage reads the new row back after an upload, so INSERT also needs a
-- SELECT policy. The bucket is public, so visitors don't need this.
create policy "Admins read bag photos"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'bag-photos' and (select public.is_admin()));

create policy "Admins update bag photos"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'bag-photos' and (select public.is_admin()));

create policy "Admins delete bag photos"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'bag-photos' and (select public.is_admin()));