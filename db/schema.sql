-- Storage Gateway Database Schema
-- For Cloudflare D1 (SQLite)

-- ============================================
-- ACCOUNTS TABLE
-- Stores credentials for each storage provider account
-- ============================================
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider IN ('cloudinary', 'r2', 'sufy')),
  name TEXT NOT NULL,
  
  -- Credentials (JSON encrypted in production)
  credentials TEXT NOT NULL,
  
  -- Account settings
  is_default BOOLEAN DEFAULT 0,
  is_active BOOLEAN DEFAULT 1,
  priority INTEGER DEFAULT 0,
  
  -- Usage tracking
  storage_used INTEGER DEFAULT 0,
  storage_limit INTEGER,
  
  -- Metadata
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_accounts_provider ON accounts(provider);
CREATE INDEX IF NOT EXISTS idx_accounts_active ON accounts(is_active);
CREATE INDEX IF NOT EXISTS idx_accounts_default ON accounts(is_default);

-- ============================================
-- ROUTING RULES TABLE
-- Smart routing rules for file uploads
-- ============================================
CREATE TABLE IF NOT EXISTS routing_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  
  -- Condition (JSON)
  -- Example: {"fileType": "image", "minSize": 0, "maxSize": 10485760}
  condition TEXT NOT NULL,
  
  -- Action (JSON)
  -- Example: {"primaryAccount": "acc_123", "backupAccount": "acc_456", "transform": {...}}
  action TEXT NOT NULL,
  
  -- Rule settings
  priority INTEGER DEFAULT 100,
  enabled BOOLEAN DEFAULT 1,
  
  -- Metadata
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_routing_rules_priority ON routing_rules(priority);
CREATE INDEX IF NOT EXISTS idx_routing_rules_enabled ON routing_rules(enabled);

-- ============================================
-- FILES TABLE
-- Registry of all uploaded files
-- ============================================
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  
  -- Source account
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  
  -- File info
  filename TEXT NOT NULL,
  size INTEGER,
  content_type TEXT,
  width INTEGER,
  height INTEGER,
  
  -- URLs
  url TEXT,
  thumbnail_url TEXT,
  
  -- Transform options (JSON)
  transform_options TEXT,
  
  -- Backup info
  backup_account_id TEXT,
  backup_url TEXT,
  backup_status TEXT DEFAULT 'none', -- none, pending, completed, failed
  
  -- Metadata (JSON)
  metadata TEXT,
  
  -- Timestamps
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  last_accessed_at INTEGER,
  
  -- Foreign key
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);

CREATE INDEX IF NOT EXISTS idx_files_key ON files(key);
CREATE INDEX IF NOT EXISTS idx_files_account ON files(account_id);
CREATE INDEX IF NOT EXISTS idx_files_provider ON files(provider);
CREATE INDEX IF NOT EXISTS idx_files_created ON files(created_at);

-- ============================================
-- ALBUMS TABLE
-- Organization for photos
-- ============================================
CREATE TABLE IF NOT EXISTS albums (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  parent_id TEXT,
  
  -- Cover image
  cover_file_id TEXT,
  
  -- Stats
  file_count INTEGER DEFAULT 0,
  total_size INTEGER DEFAULT 0,
  
  -- Metadata
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  
  FOREIGN KEY (parent_id) REFERENCES albums(id)
);

CREATE INDEX IF NOT EXISTS idx_albums_parent ON albums(parent_id);

-- ============================================
-- FILE_ALBUMS JUNCTION TABLE
-- Many-to-many relationship
-- ============================================
CREATE TABLE IF NOT EXISTS file_albums (
  file_id TEXT NOT NULL,
  album_id TEXT NOT NULL,
  position INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  
  PRIMARY KEY (file_id, album_id),
  FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
  FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE
);

-- ============================================
-- AUDIT LOG TABLE
-- Track all operations
-- ============================================
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  account_id TEXT,
  
  -- Details (JSON)
  details TEXT,
  
  -- Request info
  ip_address TEXT,
  user_agent TEXT,
  
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_log(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

-- ============================================
-- API KEYS TABLE
-- For external API access
-- ============================================
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  
  -- Permissions (JSON array)
  -- Example: ["read", "write", "delete", "admin"]
  permissions TEXT NOT NULL DEFAULT '["read"]',
  
  -- Limits
  rate_limit INTEGER DEFAULT 1000,
  
  -- Status
  is_active BOOLEAN DEFAULT 1,
  last_used_at INTEGER,
  expires_at INTEGER,
  
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

-- ============================================
-- SETTINGS TABLE
-- Global settings
-- ============================================
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
);

-- Insert default settings
INSERT OR IGNORE INTO settings (key, value) VALUES 
  ('default_provider', 'cloudinary'),
  ('auto_backup', 'true'),
  ('backup_provider', 'r2'),
  ('transform_default', '{"quality": "auto:good", "format": "auto"}');
