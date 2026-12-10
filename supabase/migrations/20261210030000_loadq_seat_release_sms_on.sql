-- Seat-release text to the client switched on (Thomas, 2026-12-10, after reviewing the wording: "yes turn it on").
-- Sent once per seat when « Libérer » is used with a reason (tablet picker), never for a seat released > 12 h ago.
update public.loadq_settings set value = 'true' where key = 'seat_release_sms';
