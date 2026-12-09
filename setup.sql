-- Homeworker. Run in the Supabase SQL Editor before publishing this version.
-- With an older installation, this closes the public board and photo bucket immediately.
-- See README.md for the operator-only procedure to move legacy entries into a private class.
begin;

create schema if not exists homeworker;
revoke all on schema homeworker from public;

create or replace function homeworker.subjects() returns text[]
language sql immutable set search_path = '' as $$
  select array['angielski','biologia','chemia','edukacja zdrowotna','edukacja obywatelska',
    'polski','francuski','hiszpański','historia','geografia','fizyka','wychowanie fizyczne','matematyka'];
$$;

create or replace function homeworker.fold(value text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(translate(coalesce(value, ''),
    'ĄĆĘŁŃÓŚŹŻąćęłńóśźż', 'ACELNOSZZacelnoszz')), '[^a-z0-9]+', ' ', 'g'));
$$;

create or replace function homeworker.legacy_subject(value text) returns text
language sql immutable set search_path = '' as $$
  select case regexp_replace(homeworker.fold(value), '^jezyk ', '')
    when 'wf' then 'wychowanie fizyczne' when 'w f' then 'wychowanie fizyczne'
    when 'wos' then 'edukacja obywatelska' when 'wiedza o spoleczenstwie' then 'edukacja obywatelska'
    else (select name from unnest(homeworker.subjects()) name
          where homeworker.fold(name) = regexp_replace(homeworker.fold(value), '^jezyk ', ''))
  end;
$$;

create table if not exists public.hw_boards (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  revision bigint not null default 1,
  retention_days integer not null default 90 check (retention_days between 30 and 730),
  created_at timestamptz not null default now()
);
create table if not exists public.hw_members (
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner','editor','viewer')),
  alias text not null default ('Osoba ' || upper(left(replace(gen_random_uuid()::text,'-',''),5))),
  joined_at timestamptz not null default now(),
  primary key(board_id,user_id)
);
create index if not exists hw_member_user on public.hw_members(user_id,board_id);
create table if not exists public.hw_invites (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  token_hash bytea not null unique,
  role text not null check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  remaining integer not null check (remaining >= 0),
  revoked boolean not null default false
);
create index if not exists hw_invites_board on public.hw_invites(board_id,created_at desc);

create table if not exists public.hw_assignments (
  id uuid primary key default gen_random_uuid(),
  subject text check (char_length(btrim(subject)) between 1 and 80),
  kind text not null,
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text not null default '' check (char_length(description) <= 4000),
  certainty text not null default 'uncertain' check (certainty in ('confirmed','likely','uncertain')),
  date_mode text not null check (date_mode in ('exact','week','unknown')),
  due_start date, due_end date,
  photos text[] not null default '{}' check (cardinality(photos) <= 5),
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((date_mode='unknown' and due_start is null and due_end is null) or
    (date_mode='exact' and due_start is not null and due_end is not null and due_end=due_start) or
    (date_mode='week' and due_start is not null and due_end is not null and due_end=due_start+6))
);
alter table public.hw_assignments add column if not exists board_id uuid references public.hw_boards(id) on delete cascade;
alter table public.hw_assignments add column if not exists legacy_subject text;
alter table public.hw_assignments add column if not exists actionable boolean not null default true;
alter table public.hw_assignments add column if not exists status text not null default 'open' check (status in ('open','cancelled'));
alter table public.hw_assignments add column if not exists event_on date;
alter table public.hw_assignments add column if not exists event_time time(0);
alter table public.hw_assignments add column if not exists url text;
alter table public.hw_assignments add column if not exists attachments jsonb not null default '[]';
alter table public.hw_assignments add column if not exists checkpoints jsonb not null default '[]';
alter table public.hw_assignments add column if not exists revision integer not null default 1;
alter table public.hw_assignments add column if not exists deleted_at timestamptz;
alter table public.hw_assignments add column if not exists series_id uuid;
alter table public.hw_assignments add column if not exists actor text;
alter table public.hw_assignments alter column subject drop not null;
alter table public.hw_assignments alter column certainty set default 'uncertain';
drop trigger if exists hw_update_history on public.hw_assignments;
drop trigger if exists hw_track_entry on public.hw_assignments;
alter table public.hw_assignments drop constraint if exists hw_assignments_kind_check;
alter table public.hw_assignments add constraint hw_assignments_kind_check check (kind in
  ('other','homework','quiz','test','reading','project','presentation','lesson','announcement','event','change'));
update public.hw_assignments set legacy_subject = coalesce(legacy_subject, subject),
  subject = homeworker.legacy_subject(subject)
where board_id is null and subject is not null and subject is distinct from homeworker.legacy_subject(subject);
update public.hw_assignments set deleted_at=updated_at where deleted and deleted_at is null;
alter table public.hw_assignments drop constraint if exists hw_fixed_subject;
alter table public.hw_assignments add constraint hw_fixed_subject
  check ((subject is not null and subject = any(homeworker.subjects())) or (subject is null and legacy_subject is not null));
create index if not exists hw_due_board on public.hw_assignments(board_id,deleted,due_start,due_end);
create index if not exists hw_event_board on public.hw_assignments(board_id,event_on);
create index if not exists hw_entry_updated on public.hw_assignments(board_id,updated_at desc,id);
create index if not exists hw_entry_subject on public.hw_assignments(board_id,subject);

create table if not exists public.hw_history (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.hw_assignments(id),
  changed_at timestamptz not null default now(),
  snapshot jsonb not null
);
alter table public.hw_history drop constraint if exists hw_history_assignment_id_fkey;
alter table public.hw_history add constraint hw_history_assignment_id_fkey
  foreign key (assignment_id) references public.hw_assignments(id) on delete cascade;
alter table public.hw_history add column if not exists actor text;
create index if not exists hw_history_lookup on public.hw_history(assignment_id,id desc);

create table if not exists public.hw_changes (
  id bigint generated always as identity primary key,
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  assignment_id uuid not null references public.hw_assignments(id) on delete cascade,
  code text not null,
  actor text,
  changed_at timestamptz not null default now()
);
create index if not exists hw_changes_board on public.hw_changes(board_id,id desc);
create table if not exists public.hw_receipts (
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  request_id uuid not null,
  entry_id uuid not null references public.hw_assignments(id) on delete cascade,
  user_id uuid not null,
  revision integer not null,
  primary key(board_id,request_id)
);
create table if not exists public.hw_schedule (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  subject text not null check (subject = any(homeworker.subjects())),
  weekday integer not null check (weekday between 1 and 7),
  start_time time(0) not null,
  end_time time(0) not null check (end_time > start_time and end_time < '24:00'),
  place text not null default '' check (char_length(place) <= 60)
);
create index if not exists hw_schedule_board on public.hw_schedule(board_id,weekday,start_time);
create table if not exists public.hw_reports (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  assignment_id uuid not null references public.hw_assignments(id) on delete cascade,
  reporter uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists hw_reports_open on public.hw_reports(board_id,resolved,created_at desc);
create table if not exists public.hw_cleanup (
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  bucket text not null,
  path text not null,
  primary key(board_id,bucket,path)
);
create table if not exists public.hw_removed_entries (
  board_id uuid not null references public.hw_boards(id) on delete cascade,
  entry_id uuid not null,
  primary key(board_id,entry_id)
);

drop policy if exists hw_read on public.hw_assignments;
drop policy if exists hw_add on public.hw_assignments;
drop policy if exists hw_edit on public.hw_assignments;
drop policy if exists hw_history_read on public.hw_history;
do $$
declare relation text;
begin
  foreach relation in array array['hw_boards','hw_members','hw_invites','hw_assignments','hw_history',
    'hw_changes','hw_receipts','hw_schedule','hw_reports','hw_cleanup','hw_removed_entries'] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from public, anon, authenticated', relation);
  end loop;
end $$;
-- Remove the old column grants as well as table grants.
revoke insert (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos),
  update (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos,deleted)
  on public.hw_assignments from anon, authenticated;

create or replace function homeworker.role_for(p_board uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.hw_members where board_id=p_board and user_id=auth.uid();
$$;

create or replace function homeworker.check_role(p_board uuid, p_write boolean default false, p_owner boolean default false)
returns text language plpgsql stable security definer set search_path = '' as $$
declare membership text := homeworker.role_for(p_board);
begin
  if membership is null or (p_owner and membership<>'owner') or (p_write and membership='viewer') then
    raise exception 'HW_ACCESS' using errcode='42501';
  end if;
  return membership;
end $$;

create or replace function homeworker.actor(p_board uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case role when 'owner' then 'Opiekun · '||alias else alias end
  from public.hw_members where board_id=p_board and user_id=auth.uid();
$$;

create or replace function homeworker.bump(p_board uuid) returns void
language sql security definer set search_path = '' as $$
  update public.hw_boards set revision=revision+1 where id=p_board;
$$;

create or replace function public.hw_list_boards() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(b)||jsonb_build_object('role',m.role,'alias',m.alias) order by b.name),'[]')
  from public.hw_members m join public.hw_boards b on b.id=m.board_id where m.user_id=auth.uid();
$$;
create or replace function public.hw_board_info(p_board uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board);
  return (select to_jsonb(b)||jsonb_build_object('role',m.role,'alias',m.alias)
    from public.hw_boards b join public.hw_members m on m.board_id=b.id
    where b.id=p_board and m.user_id=auth.uid());
end $$;

create or replace function public.hw_create_board(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare board uuid;
begin
  if auth.uid() is null then raise exception 'HW_ACCESS' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  if (select count(*) from public.hw_members where user_id=auth.uid() and role='owner') >= 12 then
    raise exception 'HW_LIMIT';
  end if;
  insert into public.hw_boards(name) values (btrim(p_name)) returning id into board;
  insert into public.hw_members(board_id,user_id,role) values (board,auth.uid(),'owner');
  return public.hw_board_info(board);
end $$;

create or replace function public.hw_join(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare invite public.hw_invites;
begin
  if auth.uid() is null then raise exception 'HW_ACCESS' using errcode='42501'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'HW_INVITE'; end if;
  select * into invite from public.hw_invites
    where token_hash=sha256(convert_to(p_token,'UTF8')) and not revoked and expires_at>now() for update;
  if not found then raise exception 'HW_INVITE'; end if;
  if exists (select 1 from public.hw_members m where m.board_id=invite.board_id and m.user_id=auth.uid()
    and (m.role='owner' or m.role=invite.role or (m.role='editor' and invite.role='viewer'))) then
    return public.hw_board_info(invite.board_id);
  end if;
  if invite.remaining=0 then raise exception 'HW_INVITE'; end if;
  if (select count(*) from public.hw_members where board_id=invite.board_id)>=150 and
    not exists (select 1 from public.hw_members where board_id=invite.board_id and user_id=auth.uid()) then
    raise exception 'HW_LIMIT';
  end if;
  insert into public.hw_members as m(board_id,user_id,role)
    values(invite.board_id,auth.uid(),invite.role)
    on conflict(board_id,user_id) do update set role=excluded.role
    where m.role<>'owner' and (excluded.role='owner' or m.role='viewer');
  update public.hw_invites set remaining=remaining-1 where id=invite.id;
  perform homeworker.bump(invite.board_id);
  return public.hw_board_info(invite.board_id);
end $$;

create or replace function public.hw_invite(p_board uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
declare invite public.hw_invites;
begin
  perform homeworker.check_role(p_board,true,true);
  perform pg_advisory_xact_lock(hashtextextended(p_board::text,1));
  if (select count(*) from public.hw_invites where board_id=p_board and created_at>now()-interval '1 day')>=25 then
    raise exception 'HW_LIMIT';
  end if;
  insert into public.hw_invites(board_id,token_hash,role,expires_at,remaining)
    values(p_board,sha256(convert_to(token,'UTF8')),p_role,now()+interval '7 days',case when p_role='owner' then 1 else 60 end)
    returning * into invite;
  return jsonb_build_object('token',token,'id',invite.id,'role',invite.role,'expires_at',invite.expires_at);
end $$;

create or replace function public.hw_manage(p_board uuid, p_action text, p_id uuid default null,
  p_name text default null, p_retention integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  case p_action
    when 'revoke' then update public.hw_invites set revoked=true where board_id=p_board and id=p_id;
    when 'remove' then delete from public.hw_members where board_id=p_board and user_id=p_id and user_id<>auth.uid();
    when 'resolve' then update public.hw_reports set resolved=true where board_id=p_board and id=p_id;
    when 'settings' then update public.hw_boards set name=btrim(p_name),retention_days=p_retention where id=p_board;
    else raise exception 'HW_INVALID';
  end case;
  perform homeworker.bump(p_board);
  return public.hw_board_info(p_board);
end $$;

create or replace function public.hw_settings(p_board uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  return jsonb_build_object(
    'invites',(select coalesce(jsonb_agg(to_jsonb(i)-'token_hash' order by i.created_at desc),'[]')
      from (select * from public.hw_invites where board_id=p_board and not revoked and expires_at>now() limit 100) i),
    'members',(select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object('self',m.user_id=auth.uid())
      order by m.joined_at),'[]') from public.hw_members m where m.board_id=p_board),
    'reports',(select coalesce(jsonb_agg(to_jsonb(r)-'reporter' || jsonb_build_object('title',a.title)
      order by r.created_at desc),'[]') from public.hw_reports r join public.hw_assignments a on a.id=r.assignment_id
      where r.board_id=p_board and not r.resolved),
    'expired',(select count(*) from public.hw_assignments a join public.hw_boards b on b.id=a.board_id
      where a.board_id=p_board and a.deleted and a.deleted_at<now()-make_interval(days=>b.retention_days)),
    'cleanup',(select count(*) from public.hw_cleanup where board_id=p_board)
  );
end $$;

create or replace function public.hw_list(p_board uuid, p_view text, p_day date, p_from date default null,
  p_to date default null, p_subject text default null, p_kind text default null, p_certainty text default null,
  p_q text default null, p_offset integer default 0, p_limit integer default 40, p_scope text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare membership text := homeworker.check_role(p_board);
declare words text[] := string_to_array(nullif(homeworker.fold(left(p_q,160)),''),' ');
declare scope_from date := case p_scope when 'today' then p_day when 'tomorrow' then p_day+1 when 'week' then p_day end;
declare scope_to date := case p_scope when 'today' then p_day when 'tomorrow' then p_day+1
  when 'week' then p_day+(7-extract(isodow from p_day)::integer) end;
begin
  if p_view not in ('active','archive','deleted','calendar','search') then raise exception 'HW_INVALID'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(query)),'[]') from (
    select a.* from public.hw_assignments a where a.board_id=p_board
    and ((p_view='deleted' and a.deleted and membership<>'viewer') or (p_view<>'deleted' and not a.deleted))
    and case p_view
      when 'active' then (a.status='open' and a.actionable)
        or greatest(a.due_end,a.event_on)>=p_day or a.updated_at >= (p_day-7)::timestamp at time zone 'Europe/Warsaw'
      when 'archive' then greatest(a.due_end,a.event_on)<p_day
        or (not a.actionable and a.event_on is null and a.due_end is null and a.updated_at < (p_day-7)::timestamp at time zone 'Europe/Warsaw')
        or a.status='cancelled'
      else true end
    and (p_subject is null or a.subject=p_subject)
    and (p_kind is null or a.kind=p_kind)
    and (p_certainty is null or a.certainty=p_certainty)
    and (p_from is null or (a.due_end>=p_from and a.due_start<=coalesce(p_to,p_from))
      or a.event_on between p_from and coalesce(p_to,p_from))
    and (scope_from is null or (a.due_end>=scope_from and a.due_start<=scope_to) or a.event_on between scope_from and scope_to)
    and (p_scope is distinct from 'unknown' or (a.date_mode='unknown' and a.event_on is null))
    and not exists (select 1 from unnest(words) token
      where strpos(homeworker.fold(concat_ws(' ',a.subject,a.legacy_subject,a.title,a.description,a.kind,
        case a.kind when 'homework' then 'praca domowa' when 'quiz' then 'kartkówka' when 'test' then 'sprawdzian'
          when 'reading' then 'lektura' when 'project' then 'projekt' when 'presentation' then 'prezentacja'
          when 'lesson' then 'notatka lekcja' when 'announcement' then 'ogłoszenie' when 'event' then 'wydarzenie'
          when 'change' then 'zmiana zajęć' else 'wpis' end,
        case a.certainty when 'confirmed' then 'potwierdzone' when 'likely' then 'zapowiedź' else 'do potwierdzenia' end)),token)=0)
    order by case when p_view in ('archive','deleted','search') then a.updated_at end desc,
      case when p_view='active' and (not a.actionable or a.status='cancelled') then 1 else 0 end,
      coalesce(a.due_start,a.event_on) nulls last,a.id
    limit least(greatest(p_limit,1),250) offset greatest(p_offset,0)
  ) query);
end $$;

create or replace function public.hw_get_entry(p_board uuid, p_entry uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare membership text := homeworker.check_role(p_board);
begin
  return (select to_jsonb(a) from public.hw_assignments a where a.board_id=p_board and a.id=p_entry
    and (not a.deleted or membership<>'viewer'));
end $$;

create or replace function public.hw_versions(p_board uuid, p_entry uuid, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true);
  return (select coalesce(jsonb_agg(to_jsonb(query) order by query.id desc),'[]') from (
    select h.id,h.assignment_id,h.changed_at,h.snapshot,h.actor
    from public.hw_history h join public.hw_assignments a on a.id=h.assignment_id
    where h.assignment_id=p_entry and a.board_id=p_board and (p_before is null or h.id<p_before)
    order by h.id desc limit 25) query);
end $$;

create or replace function public.hw_activity(p_board uuid, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare membership text := homeworker.check_role(p_board);
begin
  return (select coalesce(jsonb_agg(to_jsonb(query) order by query.id desc),'[]') from (
    select c.id,c.assignment_id,c.code,c.actor,c.changed_at,a.title,a.subject,a.due_start,a.due_end,a.date_mode
    from public.hw_changes c join public.hw_assignments a on a.id=c.assignment_id
    where c.board_id=p_board and (not a.deleted or membership<>'viewer') and (p_before is null or c.id<p_before)
    order by c.id desc limit 30) query);
end $$;

create or replace function homeworker.track_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare change_code text := 'added';
begin
  if new.board_id is null then return new; end if;
  new.actor := coalesce(homeworker.actor(new.board_id),new.actor,'Migracja');
  new.updated_at := clock_timestamp();
  if tg_op='UPDATE' and old.board_id is not null then
    insert into public.hw_history(assignment_id,changed_at,snapshot,actor)
      values(old.id,new.updated_at,to_jsonb(old),new.actor);
    new.revision := old.revision+1;
    change_code := case when not old.deleted and new.deleted then 'deleted'
      when old.deleted and not new.deleted then 'restored'
      when old.status<>new.status and new.status='cancelled' then 'cancelled'
      when current_setting('homeworker.change',true)='version' then 'version'
      when (old.date_mode,old.due_start,old.due_end,old.event_on,old.event_time)
        is distinct from (new.date_mode,new.due_start,new.due_end,new.event_on,new.event_time) then 'due'
      else 'edited' end;
  end if;
  perform homeworker.bump(new.board_id);
  -- The change row references the saved entry, so the insert runs in a separate AFTER trigger.
  perform set_config('homeworker.entry_change',change_code,true);
  return new;
end $$;

create or replace function homeworker.record_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.board_id is not null then
    insert into public.hw_changes(board_id,assignment_id,code,actor,changed_at)
      values(new.board_id,new.id,coalesce(nullif(current_setting('homeworker.entry_change',true),''),'added'),
        new.actor,new.updated_at);
  end if;
  return null;
end $$;
drop trigger if exists hw_record_change on public.hw_assignments;
create trigger hw_track_entry before insert or update on public.hw_assignments
  for each row execute function homeworker.track_entry();
create trigger hw_record_change after insert or update on public.hw_assignments
  for each row execute function homeworker.record_change();

create or replace function homeworker.once(p_board uuid,p_entry uuid,p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_request is null then raise exception 'HW_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_board::text||p_request::text,2));
  if exists (select 1 from public.hw_receipts where board_id=p_board and request_id=p_request
    and (user_id<>auth.uid() or entry_id<>p_entry)) then raise exception 'HW_INVALID'; end if;
  return (select jsonb_build_object('state','ok','entry',to_jsonb(a)) from public.hw_receipts r
    join public.hw_assignments a on a.id=r.entry_id where r.board_id=p_board and r.request_id=p_request);
end $$;

create or replace function homeworker.receipt(p_board uuid,p_request uuid,p_entry public.hw_assignments) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.hw_receipts(board_id,request_id,entry_id,user_id,revision)
    values(p_board,p_request,p_entry.id,auth.uid(),p_entry.revision);
  return jsonb_build_object('state','ok','entry',to_jsonb(p_entry));
end $$;

create or replace function public.hw_save(p_board uuid,p_entry uuid,p_request uuid,p_revision integer,
  p_data jsonb,p_repeat integer default 1,p_duplicate boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old_entry public.hw_assignments;
declare saved public.hw_assignments;
declare proposed public.hw_assignments;
declare cached jsonb;
declare attachment jsonb;
declare candidate uuid;
declare repeats integer := greatest(least(coalesce(p_repeat,1),12),1);
begin
  perform homeworker.check_role(p_board,true);
  cached:=homeworker.once(p_board,p_entry,p_request);
  if cached is not null then return cached; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_board::text,3));
  if exists(select 1 from public.hw_removed_entries where board_id=p_board and entry_id=p_entry) then
    return jsonb_build_object('state','missing');
  end if;
  select * into old_entry from public.hw_assignments where id=p_entry and board_id=p_board for update;
  if (old_entry.id is null and p_revision is not null) then return jsonb_build_object('state','missing'); end if;
  if old_entry.id is not null and (old_entry.revision is distinct from p_revision or old_entry.deleted) then
    return jsonb_build_object('state','conflict','entry',to_jsonb(old_entry));
  end if;
  proposed := jsonb_populate_record(null::public.hw_assignments,p_data);
  if proposed.subject is null or not proposed.subject=any(homeworker.subjects())
    or proposed.title is null or char_length(btrim(proposed.title)) not between 1 and 180
    or proposed.due_start not between date '1900-01-01' and date '9998-12-31'
    or proposed.due_end not between date '1900-01-01' and date '9998-12-31'
    or proposed.event_on not between date '1900-01-01' and date '9998-12-31'
    or (proposed.event_time is not null and (proposed.event_on is null or proposed.event_time >= '24:00'))
    or (proposed.url is not null and (proposed.url !~* '^https?://' or char_length(proposed.url)>2048))
    then raise exception 'HW_INVALID'; end if;
  proposed.attachments:=coalesce(proposed.attachments,'[]');
  proposed.checkpoints:=coalesce(proposed.checkpoints,'[]');
  if jsonb_typeof(proposed.checkpoints)<>'array' or jsonb_array_length(proposed.checkpoints)>8 or exists(
    select 1 from jsonb_array_elements(proposed.checkpoints) stage
    where jsonb_typeof(stage)<>'string' or char_length(btrim(stage #>> '{}')) not between 1 and 120) then
    raise exception 'HW_INVALID';
  end if;
  proposed.photos:=coalesce(proposed.photos,'{}');
  if jsonb_typeof(proposed.attachments)<>'array' or jsonb_array_length(proposed.attachments)+cardinality(proposed.photos)>5
    or not (proposed.photos <@ coalesce(old_entry.photos,'{}'))
    then raise exception 'HW_ATTACHMENT'; end if;
  for attachment in select value from jsonb_array_elements(proposed.attachments) loop
    if attachment->>'path' is null or (attachment->>'path') !~ ('^'||p_board||'/'||p_entry||'/[0-9a-f-]{36}[.](jpg|pdf)$')
      or coalesce(attachment->>'type','') not in ('image/jpeg','application/pdf')
      or char_length(coalesce(attachment->>'name','')) not between 1 and 180
      or char_length(coalesce(attachment->>'caption',''))>240
      or exists(select 1 from public.hw_cleanup where board_id=p_board and bucket='hw-private' and path=attachment->>'path')
      or not exists(select 1 from storage.objects where bucket_id='hw-private' and name=attachment->>'path')
      then raise exception 'HW_ATTACHMENT'; end if;
  end loop;
  if old_entry.id is null then
    if (select count(*) from public.hw_assignments where board_id=p_board and created_at>now()-interval '1 hour')+repeats>90 then
      raise exception 'HW_LIMIT';
    end if;
    if not coalesce(p_duplicate,false) then
      select id into candidate from public.hw_assignments
      where board_id=p_board and not deleted and subject=proposed.subject
        and homeworker.fold(title)=homeworker.fold(proposed.title)
        and due_start is not distinct from proposed.due_start and event_on is not distinct from proposed.event_on limit 1;
      if found then return jsonb_build_object('state','duplicate','entry',public.hw_get_entry(p_board,candidate)); end if;
    end if;
    if proposed.date_mode<>'exact' or proposed.due_end > date '9998-10-01' then repeats:=1; end if;
    insert into public.hw_assignments(id,board_id,subject,kind,title,description,certainty,date_mode,due_start,due_end,
      actionable,status,event_on,event_time,url,attachments,checkpoints,series_id)
    values(p_entry,p_board,proposed.subject,proposed.kind,btrim(proposed.title),coalesce(proposed.description,''),
      proposed.certainty,proposed.date_mode,proposed.due_start,proposed.due_end,proposed.actionable,proposed.status,
      proposed.event_on,proposed.event_time,proposed.url,proposed.attachments,proposed.checkpoints,case when repeats>1 then p_entry end)
    returning * into saved;
    for occurrence in 1..repeats-1 loop
      insert into public.hw_assignments(board_id,subject,kind,title,description,certainty,date_mode,due_start,due_end,
        actionable,status,event_on,event_time,url,checkpoints,series_id) values(p_board,saved.subject,saved.kind,saved.title,
        saved.description,saved.certainty,'exact',saved.due_start+7*occurrence,saved.due_end+7*occurrence,
        saved.actionable,saved.status,saved.event_on+7*occurrence,saved.event_time,saved.url,saved.checkpoints,p_entry);
    end loop;
  else
    update public.hw_assignments a set subject=proposed.subject,kind=proposed.kind,title=btrim(proposed.title),
      description=coalesce(proposed.description,''),certainty=proposed.certainty,date_mode=proposed.date_mode,
      due_start=proposed.due_start,due_end=proposed.due_end,actionable=proposed.actionable,status=proposed.status,
      event_on=proposed.event_on,event_time=proposed.event_time,url=proposed.url,attachments=proposed.attachments,
      photos=proposed.photos,checkpoints=proposed.checkpoints where a.id=p_entry and a.board_id=p_board returning a.* into saved;
  end if;
  return homeworker.receipt(p_board,p_request,saved);
end $$;

create or replace function public.hw_trash(p_board uuid,p_entry uuid,p_request uuid,p_revision integer,p_deleted boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare entry public.hw_assignments;
declare cached jsonb;
begin
  perform homeworker.check_role(p_board,true);
  cached:=homeworker.once(p_board,p_entry,p_request);
  if cached is not null then return cached; end if;
  select * into entry from public.hw_assignments where board_id=p_board and id=p_entry for update;
  if not found then return jsonb_build_object('state','missing'); end if;
  if entry.revision is distinct from p_revision then return jsonb_build_object('state','conflict','entry',to_jsonb(entry)); end if;
  if entry.deleted is distinct from p_deleted then
    update public.hw_assignments a set deleted=p_deleted,deleted_at=case when p_deleted then now() end
      where a.id=p_entry and a.board_id=p_board returning a.* into entry;
  end if;
  return homeworker.receipt(p_board,p_request,entry);
end $$;

create or replace function public.hw_restore(p_board uuid,p_entry uuid,p_request uuid,p_revision integer,p_version bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare entry public.hw_assignments;
declare prior public.hw_assignments;
declare cached jsonb;
begin
  perform homeworker.check_role(p_board,true);
  cached:=homeworker.once(p_board,p_entry,p_request);
  if cached is not null then return cached; end if;
  select * into entry from public.hw_assignments where board_id=p_board and id=p_entry for update;
  if not found then return jsonb_build_object('state','missing'); end if;
  if entry.revision is distinct from p_revision then return jsonb_build_object('state','conflict','entry',to_jsonb(entry)); end if;
  select (jsonb_populate_record(null::public.hw_assignments,h.snapshot)).* into prior
    from public.hw_history h where h.id=p_version and h.assignment_id=p_entry;
  if not found then return jsonb_build_object('state','missing'); end if;
  perform set_config('homeworker.change','version',true);
  update public.hw_assignments a set subject=coalesce(homeworker.legacy_subject(prior.subject),entry.subject),
    legacy_subject=coalesce(prior.legacy_subject,entry.legacy_subject),kind=prior.kind,title=prior.title,
    description=prior.description,certainty=prior.certainty,date_mode=prior.date_mode,due_start=prior.due_start,
    due_end=prior.due_end,actionable=coalesce(prior.actionable,true),status=coalesce(prior.status,'open'),
    event_on=prior.event_on,event_time=prior.event_time,url=prior.url,attachments=coalesce(prior.attachments,'[]'),
    photos=prior.photos,checkpoints=coalesce(prior.checkpoints,'[]') where a.id=p_entry and a.board_id=p_board returning a.* into entry;
  perform set_config('homeworker.change','',true);
  return homeworker.receipt(p_board,p_request,entry);
end $$;

create or replace function public.hw_schedule_list(p_board uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board);
  return (select coalesce(jsonb_agg(to_jsonb(s) order by s.weekday,s.start_time),'[]')
    from public.hw_schedule s where s.board_id=p_board);
end $$;
create or replace function public.hw_schedule_change(p_board uuid,p_slot uuid,p_data jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare slot public.hw_schedule;
begin
  perform homeworker.check_role(p_board,true);
  if p_data is null then delete from public.hw_schedule where board_id=p_board and id=p_slot;
  else
    slot:=jsonb_populate_record(null::public.hw_schedule,p_data);
    if not exists(select 1 from public.hw_schedule where board_id=p_board and id=p_slot)
      and (select count(*) from public.hw_schedule where board_id=p_board)>=70 then raise exception 'HW_LIMIT'; end if;
    insert into public.hw_schedule as s(id,board_id,subject,weekday,start_time,end_time,place)
      values(p_slot,p_board,slot.subject,slot.weekday,slot.start_time,slot.end_time,coalesce(slot.place,''))
      on conflict(id) do update set subject=excluded.subject,weekday=excluded.weekday,start_time=excluded.start_time,
        end_time=excluded.end_time,place=excluded.place where s.board_id=p_board;
  end if;
  perform homeworker.bump(p_board);
  return public.hw_schedule_list(p_board);
end $$;

create or replace function public.hw_report(p_board uuid,p_entry uuid,p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board);
  if public.hw_get_entry(p_board,p_entry) is null then raise exception 'HW_ACCESS' using errcode='42501'; end if;
  if (select count(*) from public.hw_reports where board_id=p_board and reporter=auth.uid() and
    created_at>now()-interval '1 day')>=10 then raise exception 'HW_LIMIT'; end if;
  insert into public.hw_reports(board_id,assignment_id,reporter,reason) values(p_board,p_entry,auth.uid(),btrim(p_reason));
end $$;

-- Pending files are inaccessible to class members once an entry is purged.
-- The owner removes the actual bytes through the Storage API, then acknowledges the job.
create or replace function public.hw_purge(p_board uuid,p_entry uuid default null,p_revision integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare entry public.hw_assignments;
declare count_deleted integer:=0;
declare retention integer;
declare old_photos text[];
begin
  perform homeworker.check_role(p_board,true,true);
  perform pg_advisory_xact_lock(hashtextextended(p_board::text,3));
  select retention_days into retention from public.hw_boards where id=p_board;
  for entry in select * from public.hw_assignments where board_id=p_board and deleted and
    (id=p_entry or (p_entry is null and deleted_at<now()-make_interval(days=>retention))) for update
  loop
    if p_entry is not null and entry.revision is distinct from p_revision then
      return jsonb_build_object('state','conflict','entry',to_jsonb(entry));
    end if;
    select coalesce(array_agg(distinct name),'{}') into old_photos from (
      select unnest(entry.photos) as name
      union select jsonb_array_elements_text(h.snapshot->'photos') from public.hw_history h where h.assignment_id=entry.id
    ) names;
    insert into public.hw_cleanup(board_id,bucket,path)
      select p_board,'hw-private',name from storage.objects
      where bucket_id='hw-private' and name like p_board||'/'||entry.id||'/%'
      on conflict do nothing;
    delete from public.hw_assignments where id=entry.id and board_id=p_board;
    insert into public.hw_removed_entries(board_id,entry_id) values(p_board,entry.id) on conflict do nothing;
    insert into public.hw_cleanup(board_id,bucket,path)
      select p_board,'hw-photos',name from storage.objects obj
      where bucket_id='hw-photos' and name=any(old_photos)
        and not exists(select 1 from public.hw_assignments a where a.photos @> array[obj.name])
        and not exists(select 1 from public.hw_history h where h.snapshot->'photos' ? obj.name)
      on conflict do nothing;
    count_deleted:=count_deleted+1;
  end loop;
  if count_deleted>0 then perform homeworker.bump(p_board); end if;
  return jsonb_build_object('state','ok','count',count_deleted);
end $$;

create or replace function public.hw_pending_cleanup(p_board uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  return (select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.hw_cleanup c where board_id=p_board);
end $$;
create or replace function public.hw_collect_unused(p_board uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  perform pg_advisory_xact_lock(hashtextextended(p_board::text,3));
  insert into public.hw_cleanup(board_id,bucket,path)
    select p_board,obj.bucket_id,obj.name from storage.objects obj
    where obj.bucket_id='hw-private' and obj.name like p_board::text||'/%'
      and obj.created_at < now()-interval '3 days'
      and not exists(select 1 from public.hw_assignments a where a.board_id=p_board
        and a.attachments @> jsonb_build_array(jsonb_build_object('path',obj.name)))
      and not exists(select 1 from public.hw_history h join public.hw_assignments a on a.id=h.assignment_id
        where a.board_id=p_board and h.snapshot->'attachments' @> jsonb_build_array(jsonb_build_object('path',obj.name)))
    on conflict do nothing;
end $$;
create or replace function public.hw_ack_cleanup(p_board uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  delete from public.hw_cleanup c where board_id=p_board
    and not exists(select 1 from storage.objects o where o.bucket_id=c.bucket and o.name=c.path);
end $$;

create or replace function public.hw_export(p_board uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_role(p_board,true,true);
  return jsonb_build_object('format','homeworker-2','board',public.hw_board_info(p_board),
    'entries',(select coalesce(jsonb_agg(to_jsonb(a) order by created_at),'[]') from public.hw_assignments a where board_id=p_board),
    'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.id),'[]') from public.hw_history h
      join public.hw_assignments a on a.id=h.assignment_id where a.board_id=p_board),
    'schedule',public.hw_schedule_list(p_board));
end $$;

create or replace function public.hw_adopt_legacy(p_board uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare adopted integer;
begin
  if not exists(select 1 from public.hw_boards where id=p_board) then raise exception 'HW_INVALID'; end if;
  update public.hw_assignments set board_id=p_board where board_id is null;
  get diagnostics adopted = row_count;
  return adopted;
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hw-photos','hw-photos',false,2097152,array['image/jpeg']),
       ('hw-private','hw-private',false,10485760,array['image/jpeg','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists hw_upload_photo on storage.objects;

create or replace function public.hw_storage_can(p_bucket text,p_path text,p_operation text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare board uuid;
declare task uuid;
declare member_role text;
begin
  if auth.uid() is null or p_bucket not in ('hw-private','hw-photos') then return false; end if;
  if p_operation in ('select','delete') and exists(select 1 from public.hw_cleanup c
    where c.path=p_path and c.bucket=p_bucket and homeworker.role_for(c.board_id)='owner') then return true; end if;
  if p_bucket='hw-photos' then
    if p_operation<>'select' then return false; end if;
    return exists(select 1 from public.hw_assignments a where
      (p_path=any(a.photos) and not a.deleted and homeworker.role_for(a.board_id) is not null)
      or (homeworker.role_for(a.board_id) in ('owner','editor') and
        (p_path=any(a.photos) or exists(select 1 from public.hw_history h
          where h.assignment_id=a.id and h.snapshot->'photos' ? p_path))));
  end if;
  if p_path !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f-]{36}[.](jpg|pdf)$' then return false; end if;
  board:=split_part(p_path,'/',1)::uuid;
  task:=split_part(p_path,'/',2)::uuid;
  member_role:=homeworker.role_for(board);
  if member_role is null then return false; end if;
  if p_operation='insert' then
    return member_role in ('editor','owner') and not exists(select 1 from public.hw_assignments
      where id=task and (board_id is distinct from board or deleted)) and
      not exists(select 1 from public.hw_removed_entries where board_id=board and entry_id=task) and
      not exists(select 1 from public.hw_cleanup where board_id=board and bucket=p_bucket and path=p_path) and
      (select count(*) from storage.objects where bucket_id=p_bucket and name like board::text||'/%'
        and created_at>now()-interval '1 hour')<120;
  end if;
  if p_operation='select' then
    return exists(select 1 from public.hw_assignments a where a.id=task and a.board_id=board and (
      (not a.deleted and a.attachments @> jsonb_build_array(jsonb_build_object('path',p_path))) or
      (member_role<>'viewer' and (a.attachments @> jsonb_build_array(jsonb_build_object('path',p_path)) or
        exists(select 1 from public.hw_history h where h.assignment_id=a.id and
        h.snapshot->'attachments' @> jsonb_build_array(jsonb_build_object('path',p_path)))))));
  end if;
  return false;
end $$;

drop policy if exists hw_asset_read on storage.objects;
drop policy if exists hw_asset_write on storage.objects;
drop policy if exists hw_asset_remove on storage.objects;
create policy hw_asset_read on storage.objects for select to authenticated
  using (bucket_id in ('hw-private','hw-photos') and public.hw_storage_can(bucket_id,name,'select'));
create policy hw_asset_write on storage.objects for insert to authenticated
  with check (bucket_id='hw-private' and public.hw_storage_can(bucket_id,name,'insert'));
create policy hw_asset_remove on storage.objects for delete to authenticated
  using (bucket_id in ('hw-private','hw-photos') and public.hw_storage_can(bucket_id,name,'delete'));

-- A permissive policy for another bucket must not grant access to Homeworker assets.
drop policy if exists hw_asset_anon_guard on storage.objects;
drop policy if exists hw_asset_select_guard on storage.objects;
drop policy if exists hw_asset_insert_guard on storage.objects;
drop policy if exists hw_asset_delete_guard on storage.objects;
drop policy if exists hw_asset_update_guard on storage.objects;
create policy hw_asset_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id not in ('hw-private','hw-photos')) with check (bucket_id not in ('hw-private','hw-photos'));
create policy hw_asset_select_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id not in ('hw-private','hw-photos') or public.hw_storage_can(bucket_id,name,'select'));
create policy hw_asset_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id not in ('hw-private','hw-photos') or public.hw_storage_can(bucket_id,name,'insert'));
create policy hw_asset_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id not in ('hw-private','hw-photos') or public.hw_storage_can(bucket_id,name,'delete'));
create policy hw_asset_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id not in ('hw-private','hw-photos')) with check (bucket_id not in ('hw-private','hw-photos'));

do $$
declare fn record;
begin
  for fn in select p.proname,p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and left(p.proname,3)='hw_' loop
    execute format('revoke all on function %s from public,anon,authenticated',fn.signature);
    if fn.proname not in ('hw_adopt_legacy','hw_before_update') then
      execute format('grant execute on function %s to authenticated',fn.signature);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
