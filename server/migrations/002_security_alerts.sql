CREATE TABLE IF NOT EXISTS security_alert_dispatch (
  id BIGSERIAL PRIMARY KEY,
  alert_type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS security_alert_dispatch_lookup_idx
  ON security_alert_dispatch(alert_type, dedupe_key, sent_at DESC);
