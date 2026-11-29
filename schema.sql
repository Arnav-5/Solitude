-- ============ SOLITUDE SCHEMA (run once in Supabase SQL Editor) ============

-- 1. ROOMS
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#6c5ce7',
  icon text not null default '💬',
  pinned boolean not null default false,
  last_preview text,
  last_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 2. MESSAGES
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null default 'text' check (type in ('text','image','file')),
  content text not null default '',
  file_path text,
  file_name text,
  file_type text,
  file_size bigint,
  pinned boolean not null default false,
  is_task boolean not null default false,
  task_done boolean not null default false,
  edited boolean not null default false,
  created_at timestamptz not null default now()
);
create index messages_room_created_idx on public.messages (room_id, created_at);
create index messages_user_idx on public.messages (user_id);

-- 3. ROW LEVEL SECURITY (each user sees only their own data)
alter table public.rooms enable row level security;
alter table public.messages enable row level security;

create policy "rooms: own rows" on public.rooms
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "messages: own rows" on public.messages
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and exists (
    select 1 from public.rooms r where r.id = room_id and r.user_id = auth.uid()));

-- 4. AUTO-UPDATE ROOM PREVIEW + TIMESTAMP ON NEW MESSAGE
create or replace function public.touch_room() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.rooms set
    last_preview = left(case
      when new.type = 'image' then '🖼 ' || coalesce(nullif(new.content,''), new.file_name)
      when new.type = 'file'  then '📎 ' || new.file_name
      else new.content end, 80),
    last_at = new.created_at
  where id = new.room_id;
  return new;
end $$;

create trigger messages_touch_room after insert on public.messages
  for each row execute function public.touch_room();

-- 5. STORAGE BUCKET (private) + POLICIES (files live in <user_id>/<room_id>/...)
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 10485760)
on conflict (id) do nothing;

create policy "files: read own" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "files: upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "files: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- 6. REALTIME SYNC
alter publication supabase_realtime add table public.rooms, public.messages;
