-- Skill catalog, version pins, upgrade proposals and commercial entitlements.
-- Declarations only: execution stays with the owning provider.
CREATE TABLE skills (
  skill_id TEXT NOT NULL,
  version TEXT NOT NULL,
  provider TEXT NOT NULL,
  capability_type TEXT NOT NULL,
  description TEXT NOT NULL,
  data_classification TEXT NOT NULL,
  availability_class TEXT NOT NULL,
  execution_locations TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'enabled' CHECK (state IN ('enabled','disabled','retired')),
  registered_at INTEGER NOT NULL,
  PRIMARY KEY (skill_id, version)
);

CREATE TABLE skill_pins (
  skill_id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  pinned_at INTEGER NOT NULL
);

CREATE TABLE skill_upgrade_proposals (
  skill_id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  proposed_at INTEGER NOT NULL
);

CREATE TABLE entitlements (
  entitlement_id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  version TEXT,
  quota INTEGER NOT NULL CHECK (quota > 0),
  consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  expires_at INTEGER,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','revoked')),
  created_at INTEGER NOT NULL
);

CREATE INDEX entitlements_principal_skill ON entitlements(principal_id, skill_id);
