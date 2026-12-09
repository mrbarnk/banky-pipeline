-- Banky Pipeline schema. Timestamps are ISO-8601 UTC strings; due dates are YYYY-MM-DD (Europe/London).

CREATE TABLE prospects (
  id TEXT PRIMARY KEY,                       -- permanent ID, e.g. UK-007
  company_name TEXT NOT NULL,
  website TEXT,
  domain TEXT,                               -- normalised host, used for duplicate detection
  industry TEXT,
  city TEXT,
  area TEXT,
  country TEXT,
  address TEXT,
  phone TEXT,
  general_email TEXT,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
  qualification_score INTEGER,
  stage TEXT NOT NULL DEFAULT 'discovered',  -- pipeline column
  estimated_setup_fee REAL,
  estimated_monthly_fee REAL,
  contracted_setup_fee REAL,                 -- only set when a deal is actually agreed
  contracted_monthly_fee REAL,
  currency TEXT NOT NULL DEFAULT 'GBP',
  next_action_note TEXT,                     -- free-text hint; the computed next task takes precedence
  tags TEXT NOT NULL DEFAULT '[]',
  discovery_questions TEXT NOT NULL DEFAULT '[]',
  follow_up_policy TEXT,                     -- JSON override of the default follow-up schedule
  extra TEXT NOT NULL DEFAULT '{}',          -- unknown imported fields are kept here, never dropped
  edited_fields TEXT NOT NULL DEFAULT '[]',  -- fields changed by hand; imports must ask before overwriting
  opted_out INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_activity_at TEXT,
  last_opened_at TEXT
);
CREATE INDEX idx_prospects_stage ON prospects(stage);
CREATE INDEX idx_prospects_domain ON prospects(domain);

CREATE TABLE stages (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'not_started',
  edited_fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_stages_prospect ON stages(prospect_id, position);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  stage_id TEXT REFERENCES stages(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'not_started',
  priority TEXT NOT NULL DEFAULT 'medium',
  due_date TEXT,
  completed_at TEXT,
  dependencies TEXT NOT NULL DEFAULT '[]',
  conditional INTEGER NOT NULL DEFAULT 0,
  kind TEXT,                                 -- send_initial | follow_up_1 | follow_up_2 | follow_up_3 | record_reply | respond_reply
  message_id TEXT,
  notes TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  extra TEXT NOT NULL DEFAULT '{}',
  edited_fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_tasks_prospect ON tasks(prospect_id);
CREATE INDEX idx_tasks_due ON tasks(status, due_date);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  type TEXT,                                 -- initial_email, linkedin_introduction, follow_up_1, reply, meeting_note, ...
  channel TEXT NOT NULL DEFAULT 'email',
  direction TEXT NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound','inbound','internal')),
  sender TEXT,
  recipient TEXT,
  contact_id TEXT,
  subject TEXT,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',      -- draft | ready | sent | received | paused | cancelled | superseded
  classification TEXT,                       -- for replies
  stage_id TEXT,
  condition_text TEXT,
  reply_to_message_id TEXT,
  scheduled_date TEXT,
  sent_at TEXT,                              -- actual sent/received time
  extra TEXT NOT NULL DEFAULT '{}',
  edited_fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_messages_prospect ON messages(prospect_id);
CREATE INDEX idx_messages_status ON messages(status);

CREATE TABLE message_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  subject TEXT,
  body TEXT,
  status TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_revisions_message ON message_revisions(message_id);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  job_title TEXT,
  email TEXT,
  email_confidence TEXT,                     -- published | found_elsewhere | unconfirmed
  phone TEXT,
  linkedin_url TEXT,
  source_url TEXT,
  verification_date TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  extra TEXT NOT NULL DEFAULT '{}',
  edited_fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_contacts_prospect ON contacts(prospect_id);

-- Research findings, sources, opportunities, demos, proposals, meetings and notes.
-- Shared shape; the type-specific fields live in `data`.
CREATE TABLE records (
  id TEXT PRIMARY KEY,
  prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('research','source','opportunity','demo','proposal','meeting','note')),
  title TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  edited_fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_records_prospect ON records(prospect_id, kind);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id TEXT REFERENCES prospects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  data TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_activity_prospect ON activity(prospect_id, created_at);
CREATE INDEX idx_activity_created ON activity(created_at);

CREATE TABLE imports (
  import_id TEXT PRIMARY KEY,
  content_hash TEXT NOT NULL,
  operation TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
