-- Run this once in Supabase: SQL Editor > New query > paste > Run.
create table public.chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  messages jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null,
  date date not null,
  time text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);
alter table public.chats enable row level security;
alter table public.events enable row level security;
create policy "own chats" on public.chats for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own events" on public.events for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Bots (for a fresh install, run this too; if you ran migration-bots.sql instead, skip this part)
alter table public.chats add column bot int not null default 1;
create table public.bots (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  slot int not null check (slot between 1 and 4),
  name text not null,
  instructions text not null default '',
  primary key (user_id, slot)
);
alter table public.bots enable row level security;
create policy "own bots" on public.bots for all using (user_id = auth.uid()) with check (user_id = auth.uid());
