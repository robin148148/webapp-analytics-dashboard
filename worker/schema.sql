CREATE TABLE IF NOT EXISTS daily_stats (
  site TEXT NOT NULL,
  date TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  uniques INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site, date)
);

CREATE TABLE IF NOT EXISTS daily_visitors (
  site TEXT NOT NULL,
  date TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  PRIMARY KEY (site, date, visitor_hash)
);

CREATE TABLE IF NOT EXISTS daily_dimensions (
  site TEXT NOT NULL,
  date TEXT NOT NULL,
  dim_type TEXT NOT NULL,
  dim_val TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site, date, dim_type, dim_val)
);

CREATE TABLE IF NOT EXISTS site_meta (
  site TEXT PRIMARY KEY,
  last_seen TEXT NOT NULL,
  last_country TEXT,
  last_referrer TEXT,
  last_path TEXT
);

CREATE INDEX IF NOT EXISTS idx_daily_stats_date ON daily_stats(date);
CREATE INDEX IF NOT EXISTS idx_daily_dimensions_site_date ON daily_dimensions(site, date);
