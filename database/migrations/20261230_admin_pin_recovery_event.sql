-- INET CARENDERIA: allow the Owner PIN recovery verification audit event.
-- Additive security-only migration; no business records are modified.
begin;
alter table public.admin_pin_security_events
  drop constraint if exists admin_pin_security_events_event_type_check;
alter table public.admin_pin_security_events
  add constraint admin_pin_security_events_event_type_check
  check (event_type in (
    'pin_enrolled',
    'pin_challenge_started',
    'pin_failed',
    'pin_verified',
    'pin_lockout',
    'pin_session_revoked',
    'pin_reset',
    'pin_recovery_verified'
  ));
commit;
