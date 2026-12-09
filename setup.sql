-- HomeworkER: run once in Supabase SQL Editor (safe to rerun).
-- WARNING: this board is intentionally publicly readable and editable.
begin;
create table if not exists public.hw_assignments (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (char_length(btrim(subject)) between 1 and 80),
  kind text not null check (kind in ('homework','quiz','test','reading')),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text not null default '' check (char_length(description) <= 4000),
  certainty text not null default 'confirmed' check (certainty in ('confirmed','likely','uncertain')),
  date_mode text not null check (date_mode in ('exact','week','unknown')),
  due_start date, due_end date,
  photos text[] not null default '{}' check (cardinality(photos) <= 5),
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((date_mode='unknown' and due_start is null and due_end is null) or
    (date_mode='exact' and due_start is not null and due_end=due_start and due_end is not null) or
    (date_mode='week' and due_start is not null and due_end is not null and due_end=due_start+6))
);
create index if not exists hw_assignments_due on public.hw_assignments(due_start);
create table if not exists public.hw_history (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.hw_assignments(id),
  changed_at timestamptz not null default now(),
  snapshot jsonb not null
);
create index if not exists hw_history_assignment on public.hw_history(assignment_id,changed_at desc);
alter table public.hw_assignments enable row level security;
alter table public.hw_history enable row level security;
revoke all on public.hw_assignments, public.hw_history from anon, authenticated;
grant select on public.hw_assignments, public.hw_history to anon, authenticated;
grant insert (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos) on public.hw_assignments to anon, authenticated;
grant update (subject,kind,title,description,certainty,date_mode,due_start,due_end,photos,deleted) on public.hw_assignments to anon, authenticated;
drop policy if exists hw_read on public.hw_assignments;
create policy hw_read on public.hw_assignments for select to anon,authenticated using (true);
drop policy if exists hw_add on public.hw_assignments;
create policy hw_add on public.hw_assignments for insert to anon,authenticated with check (not deleted);
drop policy if exists hw_edit on public.hw_assignments;
create policy hw_edit on public.hw_assignments for update to anon,authenticated using (true) with check (true);
drop policy if exists hw_history_read on public.hw_history;
create policy hw_history_read on public.hw_history for select to anon,authenticated using (true);
create or replace function public.hw_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new is not distinct from old then return old; end if;
  insert into public.hw_history(assignment_id,snapshot) values(old.id,to_jsonb(old));
  new.updated_at := clock_timestamp();
  return new;
end; $$;
revoke all on function public.hw_before_update() from public, anon, authenticated;
drop trigger if exists hw_update_history on public.hw_assignments;
create trigger hw_update_history before update on public.hw_assignments
for each row execute function public.hw_before_update();
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hw-photos','hw-photos',true,2097152,array['image/jpeg'])
on conflict (id) do update set public=true,file_size_limit=2097152,allowed_mime_types=array['image/jpeg'];
drop policy if exists hw_upload_photo on storage.objects;
create policy hw_upload_photo on storage.objects for insert to anon,authenticated
with check (bucket_id='hw-photos' and name ~ '^[0-9a-f-]{36}\.jpg$');
-- No public UPDATE or DELETE permissions on photos, to preserve history.
commit;
