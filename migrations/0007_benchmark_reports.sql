CREATE TABLE IF NOT EXISTS benchmark_reports (
  id TEXT PRIMARY KEY,
  environment TEXT NOT NULL,
  html TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
