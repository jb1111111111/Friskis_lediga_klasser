CREATE TABLE IF NOT EXISTS autobookings (
  id TEXT PRIMARY KEY,
  activity_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  business_unit_id INTEGER NOT NULL,
  business_unit_name TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  open_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','trying','booked','waitlisted','failed','cancelled','confirmed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  booking_id TEXT,
  booking_type TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_autobookings_status_open ON autobookings(status, open_at);
CREATE INDEX IF NOT EXISTS idx_autobookings_activity ON autobookings(activity_id, status);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
