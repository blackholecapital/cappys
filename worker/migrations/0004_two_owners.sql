CREATE TABLE owners (
  slot INTEGER PRIMARY KEY CHECK (slot IN (1, 2)),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (email = lower(trim(email))),
  salt TEXT NOT NULL CHECK (length(salt) = 32),
  verifier TEXT NOT NULL CHECK (length(verifier) = 64)
);
CREATE TABLE owner_sessions (
  digest TEXT PRIMARY KEY,
  slot INTEGER NOT NULL REFERENCES owners(slot) ON DELETE CASCADE,
  password_salt TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX owner_sessions_expiry ON owner_sessions(expires);
CREATE TABLE sign_in_limits (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  until INTEGER NOT NULL
);
CREATE INDEX sign_in_limits_expiry ON sign_in_limits(until);
