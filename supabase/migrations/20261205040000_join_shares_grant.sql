-- join_shares (20261205020000_join_cameras.sql) was revoked from public, anon and authenticated but never granted to
-- the Edge Functions' role: the Studio's "Unir" failed with "permission denied". Every server-only function here grants
-- service_role explicitly (create_share_group, events_to_clean).
grant execute on function public.join_shares(uuid[], bytea) to service_role;
