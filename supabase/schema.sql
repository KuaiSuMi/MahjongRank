create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  username text not null unique,
  display_name text not null,
  role text not null default 'player' check (role in ('player', 'admin')),
  dan_points integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists username text;
update public.profiles
set username = lower(coalesce(nullif(display_name, ''), split_part(email, '@', 1)))
where username is null;
alter table public.profiles alter column username set not null;
create unique index if not exists profiles_username_unique on public.profiles(username);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'submitted', 'closed')),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  correction_note text,
  constraint games_code_format check (char_length(code) between 4 and 8)
);

alter table public.games drop constraint if exists games_status_check;
alter table public.games
  add constraint games_status_check check (status in ('open', 'submitted', 'closed'));

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  display_name text not null,
  seat smallint not null check (seat between 0 and 3),
  final_score integer,
  placement smallint,
  pt numeric(6, 1),
  dan_delta integer,
  created_at timestamptz not null default now(),
  unique (game_id, profile_id),
  unique (game_id, seat)
);

alter table public.profiles enable row level security;
alter table public.games enable row level security;
alter table public.game_players enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
  );
$$;

drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update"
  on public.profiles for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "games_select_authenticated" on public.games;
create policy "games_select_authenticated"
  on public.games for select
  to authenticated
  using (true);

drop policy if exists "games_insert_owner" on public.games;

drop policy if exists "game_players_select_authenticated" on public.game_players;
create policy "game_players_select_authenticated"
  on public.game_players for select
  to authenticated
  using (true);

drop policy if exists "game_players_join_self" on public.game_players;

create or replace function public.create_game(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game_id uuid;
  v_display_name text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if exists (
    select 1
    from public.game_players gp
    join public.games g on g.id = gp.game_id
    where gp.profile_id = auth.uid()
      and g.status = 'open'
  ) then
    raise exception 'active game exists';
  end if;

  select display_name into v_display_name
  from public.profiles
  where id = auth.uid();

  if v_display_name is null then
    raise exception 'profile not found';
  end if;

  insert into public.games (code, owner_id, status)
  values (upper(trim(p_code)), auth.uid(), 'open')
  returning id into v_game_id;

  insert into public.game_players (game_id, profile_id, display_name, seat)
  values (v_game_id, auth.uid(), v_display_name, 0);

  return v_game_id;
end;
$$;

create or replace function public.join_game(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.games%rowtype;
  v_display_name text;
  v_seat smallint;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  select * into v_game
  from public.games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'open' then
    raise exception 'game not open';
  end if;

  if exists (
    select 1
    from public.game_players
    where game_id = p_game_id
      and profile_id = auth.uid()
  ) then
    raise exception 'already in this game';
  end if;

  if exists (
    select 1
    from public.game_players gp
    join public.games g on g.id = gp.game_id
    where gp.profile_id = auth.uid()
      and g.status = 'open'
  ) then
    raise exception 'active game exists';
  end if;

  if (select count(*) from public.game_players where game_id = p_game_id) >= 4 then
    raise exception 'game full';
  end if;

  select display_name into v_display_name
  from public.profiles
  where id = auth.uid();

  if v_display_name is null then
    raise exception 'profile not found';
  end if;

  select candidate.seat into v_seat
  from generate_series(0, 3) as candidate(seat)
  where not exists (
    select 1
    from public.game_players gp
    where gp.game_id = p_game_id
      and gp.seat = candidate.seat
  )
  order by candidate.seat
  limit 1;

  if v_seat is null then
    raise exception 'game full';
  end if;

  insert into public.game_players (game_id, profile_id, display_name, seat)
  values (p_game_id, auth.uid(), v_display_name, v_seat);
end;
$$;

create or replace function public.close_game(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.games%rowtype;
begin
  select * into v_game
  from public.games
  where id = p_game_id
  for update;

  if not found then
    raise exception 'game not found';
  end if;

  if v_game.status <> 'open' then
    raise exception 'only open game can be closed';
  end if;

  if v_game.owner_id <> auth.uid() and not public.is_admin() then
    raise exception 'only owner or admin can close';
  end if;

  update public.games
  set status = 'closed'
  where id = p_game_id;
end;
$$;

create or replace function public.submit_game(p_game_id uuid, p_results jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.games%rowtype;
  v_result jsonb;
begin
  select * into v_game
  from public.games
  where id = p_game_id
  for update;

  if not found then
    raise exception 'game not found';
  end if;

  if v_game.status <> 'open' then
    raise exception 'game already submitted';
  end if;

  if v_game.owner_id <> auth.uid() then
    raise exception 'only owner can submit';
  end if;

  if jsonb_array_length(p_results) <> 4 then
    raise exception 'need four results';
  end if;

  for v_result in select * from jsonb_array_elements(p_results)
  loop
    update public.game_players
    set
      final_score = (v_result->>'final_score')::integer,
      placement = (v_result->>'placement')::smallint,
      pt = (v_result->>'pt')::numeric(6, 1),
      dan_delta = (v_result->>'dan_delta')::integer
    where game_id = p_game_id
      and profile_id = (v_result->>'profile_id')::uuid;

    update public.profiles
    set dan_points = dan_points + (v_result->>'dan_delta')::integer
    where id = (v_result->>'profile_id')::uuid;
  end loop;

  update public.games
  set status = 'submitted', submitted_at = now()
  where id = p_game_id;
end;
$$;

create or replace function public.correct_game(p_game_id uuid, p_results jsonb, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.games%rowtype;
  v_old public.game_players%rowtype;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'only admin can correct';
  end if;

  select * into v_game
  from public.games
  where id = p_game_id
  for update;

  if not found then
    raise exception 'game not found';
  end if;

  if v_game.status <> 'submitted' then
    raise exception 'only submitted game can be corrected';
  end if;

  if jsonb_array_length(p_results) <> 4 then
    raise exception 'need four results';
  end if;

  for v_old in select * from public.game_players where game_id = p_game_id
  loop
    update public.profiles
    set dan_points = dan_points - coalesce(v_old.dan_delta, 0)
    where id = v_old.profile_id;
  end loop;

  for v_result in select * from jsonb_array_elements(p_results)
  loop
    update public.game_players
    set
      final_score = (v_result->>'final_score')::integer,
      placement = (v_result->>'placement')::smallint,
      pt = (v_result->>'pt')::numeric(6, 1),
      dan_delta = (v_result->>'dan_delta')::integer
    where game_id = p_game_id
      and profile_id = (v_result->>'profile_id')::uuid;

    update public.profiles
    set dan_points = dan_points + (v_result->>'dan_delta')::integer
    where id = (v_result->>'profile_id')::uuid;
  end loop;

  update public.games
  set submitted_at = now(), correction_note = nullif(p_note, '')
  where id = p_game_id;
end;
$$;

grant execute on function public.submit_game(uuid, jsonb) to authenticated;
grant execute on function public.correct_game(uuid, jsonb, text) to authenticated;
grant execute on function public.create_game(text) to authenticated;
grant execute on function public.join_game(uuid) to authenticated;
grant execute on function public.close_game(uuid) to authenticated;
