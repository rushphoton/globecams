-- GlobeCams schema. The licensing rules from section 1 of the build plan are
-- encoded as CHECK constraints so a future session cannot undo them by writing
-- well-intentioned code. Policies in documents decay; constraints do not.
PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- catalogue
CREATE TABLE IF NOT EXISTS cameras (
  id              TEXT PRIMARY KEY,
  tier            TEXT NOT NULL CHECK (tier IN ('A','B','C','D')),
  name            TEXT NOT NULL,
  country         TEXT NOT NULL,
  country_name    TEXT NOT NULL,
  continent       TEXT NOT NULL,
  lat             REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon             REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
  tz_offset       INTEGER NOT NULL CHECK (tz_offset BETWEEN -12 AND 14),
  category        TEXT NOT NULL CHECK (category IN
                    ('beach','mountain','city','wildlife','harbour','airport',
                     'ski','traffic','weather','space','volcano')),

  youtube_id      TEXT,      -- tier A only
  stream_url      TEXT,      -- tier B only: .m3u8 or refreshing .jpg
  embed_html      TEXT,      -- tier C only: operator snippet, rendered ONLY in a
                             --   sandboxed iframe on a cookieless subdomain
  external_url    TEXT,      -- tier D only
  poster_key      TEXT,      -- R2 key, or a youtube thumbnail URL for tier A

  rights_basis    TEXT NOT NULL CHECK (rights_basis IN
                    ('youtube_embed','open_licence','operator_optin','link_only')),
  licence_name    TEXT NOT NULL,
  licence_url     TEXT NOT NULL,
  licence_seen_at TEXT NOT NULL,
  attribution     TEXT NOT NULL,
  takedown_state  TEXT NOT NULL DEFAULT 'live'
                    CHECK (takedown_state IN ('live','suppressed','removed')),
  added_at        TEXT NOT NULL DEFAULT (datetime('now')),

  -- section 1.1 / 1.2, as constraints
  CHECK (tier != 'D' OR poster_key   IS NULL),      -- never hotlink a still from a closed site
  CHECK (tier != 'D' OR external_url IS NOT NULL),
  CHECK (tier != 'A' OR youtube_id   IS NOT NULL),
  CHECK (tier != 'B' OR stream_url   IS NOT NULL),
  CHECK (tier != 'C' OR embed_html   IS NOT NULL),
  CHECK (tier  = 'D' OR poster_key   IS NOT NULL),
  CHECK (tier != 'D' OR rights_basis = 'link_only'),
  CHECK (tier != 'A' OR rights_basis = 'youtube_embed'),
  CHECK (length(attribution) > 0)
);
CREATE INDEX IF NOT EXISTS idx_cam_live ON cameras(takedown_state, tier);
CREATE INDEX IF NOT EXISTS idx_cam_geo  ON cameras(country, category);
CREATE INDEX IF NOT EXISTS idx_cam_cont ON cameras(continent);

-- ------------------------------------------------------------------- people
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  pw_hash       TEXT NOT NULL,          -- PBKDF2-SHA256 via WebCrypto, salted
  pw_salt       TEXT NOT NULL,
  handle        TEXT NOT NULL UNIQUE CHECK (length(handle) BETWEEN 3 AND 20),
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','mod','admin')),
  email_ok      INTEGER NOT NULL DEFAULT 0,
  age_attested  INTEGER NOT NULL DEFAULT 0,   -- 16+ self-declaration, NOT age assurance
  banned_until  TEXT,
  ban_reason    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  -- deliberately absent: ip address, geo, any location column. See the CI grep.
);
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sess_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS email_tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS favourites (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL DEFAULT 0,
  added_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, camera_id)
);

CREATE TABLE IF NOT EXISTS muted (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, camera_id)
);

-- --------------------------------------------------------------------- chat
CREATE TABLE IF NOT EXISTS rooms (
  camera_id     TEXT PRIMARY KEY REFERENCES cameras(id) ON DELETE CASCADE,
  state         TEXT NOT NULL DEFAULT 'closed'
                  CHECK (state IN ('closed','open','slow','frozen')),
  shards        INTEGER NOT NULL DEFAULT 1 CHECK (shards >= 1),
  opened_at     TEXT,
  last_msg_at   TEXT,
  msg_count     INTEGER NOT NULL DEFAULT 0,
  frozen_by     TEXT REFERENCES users(id),
  frozen_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_rooms_open ON rooms(state, last_msg_at);

-- 30-day audit trail. The Durable Object holds the live copy; this is the record
-- a regulator asks for. Rows are never deleted, only tombstoned.
CREATE TABLE IF NOT EXISTS chat_messages (
  id          TEXT PRIMARY KEY,
  camera_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  mod_verdict TEXT NOT NULL CHECK (mod_verdict IN ('clean','flagged','blocked')),
  mod_scores  TEXT,
  deleted_at  TEXT,
  deleted_by  TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_msg_cam  ON chat_messages(camera_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_msg_user ON chat_messages(user_id, created_at DESC);

-- ----------------------------------------------- DSA notice-and-action register
CREATE TABLE IF NOT EXISTS reports (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('message','camera','user')),
  target_id       TEXT NOT NULL,
  reporter_id     TEXT REFERENCES users(id),   -- nullable: anonymous reports accepted
  reason          TEXT NOT NULL,
  detail          TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  state           TEXT NOT NULL DEFAULT 'open'
                    CHECK (state IN ('open','upheld','rejected')),
  decided_at      TEXT,
  decided_by      TEXT REFERENCES users(id),
  decision_reason TEXT,                        -- DSA requires a statement of reasons
  CHECK (state = 'open' OR decision_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_rep_open ON reports(state, created_at DESC);

-- ------------------------------------------------------------------ ops log
CREATE TABLE IF NOT EXISTS ops_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL DEFAULT (datetime('now')),
  kind    TEXT NOT NULL,
  detail  TEXT NOT NULL
);
