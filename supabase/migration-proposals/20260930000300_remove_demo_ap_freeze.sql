-- GATED LOT 6 — do not promote until real AP health reporting and catalogue
-- behavior have been validated. The current trigger rewrites offline to online
-- and disconnected to connected, defeating the relay heartbeat.

drop trigger if exists ap_freeze_demo on public.access_points;
drop function if exists public.freeze_ap_status_for_demo();
