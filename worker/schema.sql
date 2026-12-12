-- Signed by Sadie order workflow. Apply with:
--   npx wrangler d1 execute sadie-orders --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,           -- internal id, used by the studio
  code          TEXT NOT NULL UNIQUE,       -- secret code in the customer's tracking link
  name          TEXT NOT NULL,
  contact       TEXT NOT NULL DEFAULT '',   -- Instagram/TikTok handle, phone or email
  occasion      TEXT NOT NULL DEFAULT '',
  words         TEXT NOT NULL DEFAULT '',
  size          TEXT NOT NULL DEFAULT '',
  date_needed   TEXT NOT NULL DEFAULT '',
  delivery      TEXT NOT NULL DEFAULT '',
  ideas         TEXT NOT NULL DEFAULT '',
  price         TEXT NOT NULL DEFAULT '',   -- free text, e.g. "$45"
  notes         TEXT NOT NULL DEFAULT '',   -- private studio notes, never shown to the customer
  stage         TEXT NOT NULL DEFAULT 'new',-- new, mockup, approval, started, complete
  archived      INTEGER NOT NULL DEFAULT 0,
  approved_at   TEXT,
  studio_seen_at   TEXT,
  customer_seen_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_stage ON orders(stage, archived);

CREATE TABLE IF NOT EXISTS messages (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sender     TEXT NOT NULL,                 -- sadie, customer, system
  body       TEXT NOT NULL DEFAULT '',
  image_id   TEXT,
  is_mockup  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_order ON messages(order_id, created_at);

-- Pictures are resized in the browser (max 1600px JPEG) and kept here, so no extra storage service is needed.
CREATE TABLE IF NOT EXISTS images (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  data       BLOB NOT NULL,
  created_at TEXT NOT NULL
);
