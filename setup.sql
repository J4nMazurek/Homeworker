-- Homeworker. Run in Supabase SQL Editor to enable one open, shared board.
-- If upgrading with several former boards, select which one to publish below.
begin;
-- select set_config('homeworker.open_board', 'EXISTING-BOARD-UUID', true);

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

-- Older installations allowed only exact dates or full weeks. Keep both and add inclusive ranges.
alter table public.hw_assignments drop constraint if exists hw_assignments_date_mode_check;
alter table public.hw_assignments drop constraint if exists hw_assignments_check;
alter table public.hw_assignments drop constraint if exists hw_valid_dates;
alter table public.hw_assignments add constraint hw_valid_dates check (
  (date_mode='unknown' and due_start is null and due_end is null) or
  (date_mode='exact' and due_start is not null and due_end is not null and due_end=due_start) or
  (date_mode='week' and due_start is not null and due_end is not null and due_end=due_start+6) or
  (date_mode='range' and due_start is not null and due_end is not null and due_end>=due_start)
);
alter table public.hw_receipts alter column user_id drop not null;
drop trigger if exists hw_record_change on public.hw_assignments;

create table if not exists homeworker.public_board (
  singleton boolean primary key default true check(singleton),
  board_id uuid not null references public.hw_boards(id)
);
do $$
declare chosen uuid;
declare requested text := nullif(current_setting('homeworker.open_board',true),'');
declare existing integer;
begin
  select board_id into chosen from homeworker.public_board where singleton;
  if chosen is null then
    if requested is not null then
      select id into chosen from public.hw_boards where id=requested::uuid;
      if chosen is null then raise exception 'The selected Homeworker board does not exist'; end if;
    else
      select count(*),(array_agg(id))[1] into existing,chosen from public.hw_boards;
      if existing>1 then raise exception 'Several Homeworker boards exist. Set homeworker.open_board at the top of setup.sql'; end if;
      if existing=0 then insert into public.hw_boards(name) values('Plan klasy') returning id into chosen; end if;
    end if;
    insert into homeworker.public_board(board_id) values(chosen);
  elsif requested is not null and chosen<>requested::uuid then
    raise exception 'A Homeworker board is already published';
  end if;
  -- Entries from the original single-board version were already public.
  update public.hw_assignments set board_id=chosen where board_id is null;
end $$;

create table if not exists public.hw_comments (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.hw_assignments(id) on delete cascade,
  request_id uuid not null unique,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index if not exists hw_comment_thread on public.hw_comments(assignment_id,id desc) where not deleted;
create table if not exists public.hw_votes (
  assignment_id uuid not null references public.hw_assignments(id) on delete cascade,
  voter uuid not null,
  vote smallint not null check(vote in (-1,1)),
  primary key(assignment_id,voter)
);

drop policy if exists hw_read on public.hw_assignments;
drop policy if exists hw_add on public.hw_assignments;
drop policy if exists hw_edit on public.hw_assignments;
drop policy if exists hw_history_read on public.hw_history;
do $$
declare relation text;
begin
  foreach relation in array array['hw_boards','hw_assignments','hw_history','hw_changes','hw_receipts',
    'hw_cleanup','hw_removed_entries','hw_comments','hw_votes','hw_members','hw_invites','hw_schedule','hw_reports'] loop
    if to_regclass('public.'||relation) is not null then
      execute format('alter table public.%I enable row level security', relation);
      execute format('revoke all on public.%I from public, anon, authenticated', relation);
    end if;
  end loop;
end $$;
revoke insert (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos),
  update (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos,deleted)
  on public.hw_assignments from anon, authenticated;

create or replace function homeworker.public_board_id() returns uuid
language sql stable set search_path = '' as $$
  select board_id from homeworker.public_board where singleton;
$$;

create or replace function homeworker.check_board(p_board uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_board is null or p_board is distinct from homeworker.public_board_id() then
    raise exception 'HW_ACCESS' using errcode='42501';
  end if;
end $$;

create or replace function public.hw_board_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',id,'revision',revision) from public.hw_boards where id=homeworker.public_board_id();
$$;

create or replace function homeworker.social(p_entry uuid,p_voter uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'upvotes',count(*) filter (where v.vote=1),
    'downvotes',count(*) filter (where v.vote=-1),
    'my_vote',coalesce(max(v.vote) filter (where v.voter=p_voter),0),
    'comment_count',(select count(*) from public.hw_comments c where c.assignment_id=p_entry and not c.deleted))
  from public.hw_votes v where v.assignment_id=p_entry;
$$;

create or replace function homeworker.entry_json(a public.hw_assignments,p_voter uuid) returns jsonb
language sql stable set search_path = '' as $$
  select (to_jsonb(a)-'actor') || homeworker.social(a.id,p_voter);
$$;

drop function if exists public.hw_list(uuid,text,date,date,date,text,text,text,text,integer,integer,text);
drop function if exists public.hw_get_entry(uuid,uuid);

create or replace function homeworker.bump(p_board uuid) returns void
language sql security definer set search_path = '' as $$
  update public.hw_boards set revision=revision+1 where id=p_board;
$$;

create or replace function public.hw_list(p_board uuid, p_view text, p_day date, p_from date default null,
  p_to date default null, p_subject text default null, p_kind text default null, p_certainty text default null,
  p_q text default null, p_offset integer default 0, p_limit integer default 40, p_scope text default null, p_voter uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare words text[] := string_to_array(nullif(homeworker.fold(left(p_q,160)),''),' ');
declare scope_from date := case p_scope when 'today' then p_day when 'tomorrow' then p_day+1 when 'week' then p_day end;
declare scope_to date := case p_scope when 'today' then p_day when 'tomorrow' then p_day+1
  when 'week' then p_day+(7-extract(isodow from p_day)::integer) end;
begin
  perform homeworker.check_board(p_board);
  if p_view not in ('active','archive','deleted','calendar','search') then raise exception 'HW_INVALID'; end if;
  return (select coalesce(jsonb_agg(homeworker.entry_json(query.entry,p_voter)),'[]') from (
    select a as entry from public.hw_assignments a where a.board_id=p_board
    and a.deleted=(p_view='deleted')
    and case p_view
      when 'active' then (a.status='open' and a.actionable and a.kind not in ('quiz','test'))
        or greatest(a.due_end,a.event_on)>=p_day or a.updated_at >= (p_day-7)::timestamp at time zone 'Europe/Warsaw'
      when 'archive' then greatest(a.due_end,a.event_on)<p_day
        or ((not a.actionable or a.kind in ('quiz','test')) and a.event_on is null and a.due_end is null and a.updated_at < (p_day-7)::timestamp at time zone 'Europe/Warsaw')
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
      case when p_view='active' and ((not a.actionable or a.kind in ('quiz','test')) or a.status='cancelled') then 1 else 0 end,
      coalesce(a.due_start,a.event_on) nulls last,a.id
    limit least(greatest(p_limit,1),250) offset greatest(p_offset,0)
  ) query);
end $$;

create or replace function public.hw_get_entry(p_board uuid, p_entry uuid, p_voter uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_board(p_board);
  return (select homeworker.entry_json(a,p_voter) from public.hw_assignments a where a.board_id=p_board and a.id=p_entry);
end $$;

create or replace function public.hw_versions(p_board uuid, p_entry uuid, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_board(p_board);
  return (select coalesce(jsonb_agg(to_jsonb(query) order by query.id desc),'[]') from (
    select h.id,h.assignment_id,h.changed_at,h.snapshot-'actor' as snapshot
    from public.hw_history h join public.hw_assignments a on a.id=h.assignment_id
    where h.assignment_id=p_entry and a.board_id=p_board and (p_before is null or h.id<p_before)
    order by h.id desc limit 25) query);
end $$;

create or replace function public.hw_activity(p_board uuid, p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_board(p_board);
  return (select coalesce(jsonb_agg(to_jsonb(query) order by query.id desc),'[]') from (
    select c.id,c.assignment_id,c.code,c.changed_at,a.title,a.subject,a.due_start,a.due_end,a.date_mode
    from public.hw_changes c join public.hw_assignments a on a.id=c.assignment_id
    where c.board_id=p_board and (p_before is null or c.id<p_before)
    order by c.id desc limit 30) query);
end $$;

create or replace function homeworker.track_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare change_code text := 'added';
begin
  if new.board_id is null then return new; end if;
  new.actor := 'Anonim';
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
    and entry_id<>p_entry) then raise exception 'HW_INVALID'; end if;
  return (select jsonb_build_object('state','ok','entry',to_jsonb(a)) from public.hw_receipts r
    join public.hw_assignments a on a.id=r.entry_id where r.board_id=p_board and r.request_id=p_request);
end $$;

create or replace function homeworker.receipt(p_board uuid,p_request uuid,p_entry public.hw_assignments) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.hw_receipts(board_id,request_id,entry_id,revision)
    values(p_board,p_request,p_entry.id,p_entry.revision);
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
  perform homeworker.check_board(p_board);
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
  if proposed.kind in ('quiz','test') then proposed.actionable:=false; end if;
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
        and due_start is not distinct from proposed.due_start and due_end is not distinct from proposed.due_end
        and event_on is not distinct from proposed.event_on limit 1;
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
  perform homeworker.check_board(p_board);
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
  perform homeworker.check_board(p_board);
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
    due_end=prior.due_end,actionable=(coalesce(prior.actionable,true) and prior.kind not in ('quiz','test')),status=coalesce(prior.status,'open'),
    event_on=prior.event_on,event_time=prior.event_time,url=prior.url,attachments=coalesce(prior.attachments,'[]'),
    photos=prior.photos,checkpoints=coalesce(prior.checkpoints,'[]') where a.id=p_entry and a.board_id=p_board returning a.* into entry;
  perform set_config('homeworker.change','',true);
  return homeworker.receipt(p_board,p_request,entry);
end $$;

create or replace function homeworker.check_thread(p_board uuid,p_entry uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform homeworker.check_board(p_board);
  perform 1 from public.hw_assignments where id=p_entry and board_id=p_board and not deleted for share;
  if not found then raise exception 'HW_ACCESS' using errcode='42501'; end if;
end $$;

create or replace function public.hw_list_comments(p_board uuid,p_entry uuid,p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform homeworker.check_board(p_board);
  return (select coalesce(jsonb_agg(to_jsonb(c) order by c.id desc),'[]') from (
    select h.id,h.body,h.created_at from public.hw_comments h
    join public.hw_assignments a on a.id=h.assignment_id
    where a.board_id=p_board and a.id=p_entry and not a.deleted and not h.deleted
      and (p_before is null or h.id<p_before)
    order by h.id desc limit 25) c);
end $$;

create or replace function public.hw_add_comment(p_board uuid,p_entry uuid,p_request uuid,p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare posted public.hw_comments;
declare body_text text := regexp_replace(coalesce(p_body,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
  perform homeworker.check_thread(p_board,p_entry);
  if p_request is null or char_length(body_text) not between 1 and 1000 then
    raise exception 'HW_INVALID';
  end if;
  insert into public.hw_comments(assignment_id,request_id,body) values(p_entry,p_request,body_text)
    on conflict(request_id) do nothing returning * into posted;
  if found then perform homeworker.bump(p_board);
  else
    select * into posted from public.hw_comments where request_id=p_request and assignment_id=p_entry;
    if not found then raise exception 'HW_INVALID'; end if;
  end if;
  return to_jsonb(posted)-'request_id'-'assignment_id';
end $$;

create or replace function public.hw_delete_comment(p_board uuid,p_entry uuid,p_comment bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_thread(p_board,p_entry);
  update public.hw_comments set deleted=true where id=p_comment and assignment_id=p_entry and not deleted;
  if found then perform homeworker.bump(p_board); end if;
end $$;

create or replace function public.hw_vote(p_board uuid,p_entry uuid,p_voter uuid,p_vote integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform homeworker.check_thread(p_board,p_entry);
  if p_voter is null or p_vote is null or p_vote not in (-1,0,1) then raise exception 'HW_INVALID'; end if;
  if p_vote=0 then
    delete from public.hw_votes where assignment_id=p_entry and voter=p_voter;
  else
    insert into public.hw_votes as v(assignment_id,voter,vote) values(p_entry,p_voter,p_vote)
      on conflict (assignment_id,voter) do update set vote=excluded.vote where v.vote<>excluded.vote;
  end if;
  if found then perform homeworker.bump(p_board); end if;
  return homeworker.social(p_entry,p_voter);
end $$;

-- Existing object names stay in place. The anonymous API can read media referenced by the open board.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hw-photos','hw-photos',false,2097152,array['image/jpeg']),
       ('hw-private','hw-private',false,10485760,array['image/jpeg','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create or replace function public.hw_storage_can(p_bucket text,p_path text,p_operation text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare board uuid := homeworker.public_board_id();
declare entry uuid;
begin
  if board is null then return false; end if;
  if p_bucket='hw-photos' and p_operation='select' then
    return exists(select 1 from public.hw_assignments a where a.board_id=board and (
      p_path=any(a.photos) or exists(select 1 from public.hw_history h
        where h.assignment_id=a.id and h.snapshot->'photos' ? p_path)));
  end if;
  if p_bucket<>'hw-private' or p_path !~ ('^'||board||'/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f-]{36}[.](jpg|pdf)$')
    then return false; end if;
  entry:=split_part(p_path,'/',2)::uuid;
  if p_operation='insert' then
    return not exists(select 1 from public.hw_assignments
      where id=entry and (board_id is distinct from board or deleted))
      and not exists(select 1 from public.hw_removed_entries where board_id=board and entry_id=entry)
      and not exists(select 1 from public.hw_cleanup where board_id=board and bucket=p_bucket and path=p_path)
      and (select count(*) from storage.objects where bucket_id=p_bucket and name like board::text||'/%'
        and created_at>now()-interval '1 hour')<120;
  end if;
  if p_operation='select' then
    return exists(select 1 from public.hw_assignments a where a.id=entry and a.board_id=board and (
      a.attachments @> jsonb_build_array(jsonb_build_object('path',p_path))
      or exists(select 1 from public.hw_history h where h.assignment_id=a.id and
        h.snapshot->'attachments' @> jsonb_build_array(jsonb_build_object('path',p_path)))));
  end if;
  return false;
end $$;

drop policy if exists hw_upload_photo on storage.objects;
drop policy if exists hw_asset_read on storage.objects;
drop policy if exists hw_asset_write on storage.objects;
drop policy if exists hw_asset_remove on storage.objects;
drop policy if exists hw_asset_anon_guard on storage.objects;
drop policy if exists hw_asset_select_guard on storage.objects;
drop policy if exists hw_asset_insert_guard on storage.objects;
drop policy if exists hw_asset_delete_guard on storage.objects;
drop policy if exists hw_asset_update_guard on storage.objects;
create policy hw_asset_read on storage.objects for select to anon,authenticated
  using (bucket_id in ('hw-private','hw-photos') and public.hw_storage_can(bucket_id,name,'select'));
create policy hw_asset_write on storage.objects for insert to anon,authenticated
  with check (bucket_id='hw-private' and public.hw_storage_can(bucket_id,name,'insert'));
create policy hw_asset_select_guard on storage.objects as restrictive for select to anon,authenticated
  using (bucket_id not in ('hw-private','hw-photos') or public.hw_storage_can(bucket_id,name,'select'));
create policy hw_asset_insert_guard on storage.objects as restrictive for insert to anon,authenticated
  with check (bucket_id not in ('hw-private','hw-photos') or public.hw_storage_can(bucket_id,name,'insert'));
create policy hw_asset_delete_guard on storage.objects as restrictive for delete to anon,authenticated
  using (bucket_id not in ('hw-private','hw-photos'));
create policy hw_asset_update_guard on storage.objects as restrictive for update to anon,authenticated
  using (bucket_id not in ('hw-private','hw-photos')) with check (bucket_id not in ('hw-private','hw-photos'));

-- Old invitation, role and timetable functions are retired, even on an upgraded database.
do $$
declare signature regprocedure;
begin
  for signature in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and left(p.proname,3)='hw_' loop
    execute format('revoke all on function %s from public,anon,authenticated',signature);
  end loop;
end $$;
grant execute on function public.hw_board_info(),
  public.hw_list(uuid,text,date,date,date,text,text,text,text,integer,integer,text,uuid),
  public.hw_get_entry(uuid,uuid,uuid),public.hw_versions(uuid,uuid,bigint),public.hw_activity(uuid,bigint),
  public.hw_save(uuid,uuid,uuid,integer,jsonb,integer,boolean),public.hw_trash(uuid,uuid,uuid,integer,boolean),
  public.hw_restore(uuid,uuid,uuid,integer,bigint),public.hw_list_comments(uuid,uuid,bigint),
  public.hw_add_comment(uuid,uuid,uuid,text),public.hw_delete_comment(uuid,uuid,bigint),public.hw_vote(uuid,uuid,uuid,integer),
  public.hw_storage_can(text,text,text) to anon,authenticated;

notify pgrst, 'reload schema';
commit;
