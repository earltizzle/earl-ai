-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Adds multiple bots. Your existing chats stay with bot 1 (the Calendar bot).
alter table public.chats add column if not exists bot int not null default 1;

create table if not exists public.bots (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  slot int not null check (slot between 1 and 4),
  name text not null,
  instructions text not null default '',
  primary key (user_id, slot)
);
alter table public.bots enable row level security;
create policy "own bots" on public.bots for all using (user_id = auth.uid()) with check (user_id = auth.uid());
