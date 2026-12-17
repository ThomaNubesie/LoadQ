-- Thomas, 2026-12-17: "admin text message and my personal text message are not separate in my app". The principal admin's
-- account is also « LoadQ Support », so support chats and his personal chats shared one thread per person.
-- messages.channel: 'support' (the Messages/Support screens and the admin inbox) or 'personal' (chat from the queue, a
-- loading list, a profile). The app sets it; an older app that does not is filled by the trigger the old way: a message
-- involving an admin is 'support', anything else 'personal'. Existing messages are classified the same way.
alter table public.messages add column if not exists channel text check (channel in ('support', 'personal'));

create or replace function public.messages_channel_default()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.channel is null then
    new.channel := case when exists (select 1 from public.drivers d where d.is_admin and d.id in (new.sender_id, new.recipient_id))
                        then 'support' else 'personal' end;
  end if;
  return new;
end $$;
drop trigger if exists messages_channel_default_trg on public.messages;
create trigger messages_channel_default_trg before insert on public.messages for each row execute function public.messages_channel_default();

update public.messages m set channel = case when exists (select 1 from public.drivers d where d.is_admin and d.id in (m.sender_id, m.recipient_id))
                                            then 'support' else 'personal' end
 where m.channel is null;
create index if not exists messages_channel_idx on public.messages (channel, recipient_id, sender_id);
