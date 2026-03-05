-- Migration: Multipart Upload Tables
-- For large file uploads (5GB+)

-- Track multipart upload sessions
CREATE TABLE IF NOT EXISTS multipart_uploads (
  id TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL,
  
  -- File info
  filename TEXT NOT NULL,
  content_type TEXT,
  total_size INTEGER,
  
  -- Settings
  vendor_id TEXT DEFAULT 'default',
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  folder TEXT,
  
  -- Chunking
  part_size INTEGER DEFAULT 104857600, -- 100MB default
  total_parts INTEGER DEFAULT 0,
  uploaded_parts INTEGER DEFAULT 0,
  
  -- Status
  status TEXT DEFAULT 'pending', -- pending, uploading, completed, aborted
  
  -- Result
  result_url TEXT,
  result_key TEXT,
  
  -- Metadata
  metadata TEXT, -- JSON
  
  -- Timestamps
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER,
  expires_at INTEGER -- Auto-cleanup after expiry
);

CREATE INDEX IF NOT EXISTS idx_multipart_uploads_upload_id ON multipart_uploads(upload_id);
CREATE INDEX IF NOT EXISTS idx_multipart_uploads_status ON multipart_uploads(status);
CREATE INDEX IF NOT EXISTS idx_multipart_uploads_account ON multipart_uploads(account_id);
CREATE INDEX IF NOT EXISTS idx_multipart_uploads_expires ON multipart_uploads(expires_at);

-- Track individual parts
CREATE TABLE IF NOT EXISTS multipart_parts (
  id TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL,
  part_number INTEGER NOT NULL,
  
  -- Part info
  size INTEGER NOT NULL,
  etag TEXT, -- For verification
  
  -- Status
  status TEXT DEFAULT 'pending', -- pending, uploaded, failed
  
  -- Timestamps
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  uploaded_at INTEGER,
  
  -- Foreign key
  FOREIGN KEY (upload_id) REFERENCES multipart_uploads(upload_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_multipart_parts_upload ON multipart_parts(upload_id);
CREATE INDEX IF NOT EXISTS idx_multipart_parts_number ON multipart_parts(upload_id, part_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_multipart_parts_unique ON multipart_parts(upload_id, part_number);
