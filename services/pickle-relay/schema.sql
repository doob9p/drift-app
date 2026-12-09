-- v1 (kept so old deployments migrate in place)
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT,
  question TEXT,
  answer TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- v2: several agents (Pickle, Vooy, Cue, …), chat rooms, one job per agent per message
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  mode TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- author: 'me', 'lead' (Drift coordinator) or an agent id. kind: text | question | answer
-- attach: material the lead passes on from other agents (shown as reference, not as the request)
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  author TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  targets TEXT,
  job_id TEXT,
  attach TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_room ON messages (room_id, created_at);

-- status: pending | working | needs_confirm | done
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  status TEXT NOT NULL,
  question TEXT,
  answer TEXT,
  answer_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_agent ON jobs (agent_id, status, created_at);
CREATE INDEX IF NOT EXISTS jobs_room ON jobs (room_id);
