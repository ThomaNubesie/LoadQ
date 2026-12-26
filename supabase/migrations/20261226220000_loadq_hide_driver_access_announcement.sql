-- 2026-12-26 09:01 (Thomas: "it should hide till i tell you to display"): withdraw the driver-access announcement from
-- every driver's app (the 207 unread alerts). The announcement text stays in loadq_announcements; to show it later:
--   select public.loadq__announce_to('driver_access_2027_01', (select array_agg(id) from drivers where not coalesce(blocked,false)));
-- Payment reminders are paused with it, since they speak of the same change.
delete from public.alerts where kind = 'announce' and ref = 'driver_access_2027_01';
update public.loadq_settings set value = 'false', updated_at = now() where key = 'membership_reminders_on';
