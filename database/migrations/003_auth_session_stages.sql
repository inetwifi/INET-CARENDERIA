-- Extend the staged login states used by first-run Owner setup.
begin;
alter table auth_sessions drop constraint if exists auth_sessions_stage_check;
alter table auth_sessions add constraint auth_sessions_stage_check check (stage in ('credentials_pending','pin_setup_pending','pin_pending','authenticated'));
commit;
