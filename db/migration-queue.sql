-- Migration: Upload Queue Table
-- For batch upload processing

CREATE TABLE IF NOT EXISTS upload_queue (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  
  -- File info
  filename TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  content_type TEXT,
  file_data TEXT,  -- Base64 encoded for small files, or temp reference
  
  -- Upload settings
  vendor_id TEXT DEFAULT 'default',
  folder TEXT,
  backup_to_r2 BOOLEAN DEFAULT 1,
  account_id TEXT,
  
  -- Status tracking
  status TEXT DEFAULT 'pending',  -- pending, processing, completed, failed
  position INTEGER DEFAULT 0,
  
  -- Result
  result_url TEXT,
  result_thumbnail_url TEXT,
  result_original_url TEXT,
  result_provider TEXT,
  result_account_id TEXT,
  error_message TEXT,
  
  -- Timestamps
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  started_at INTEGER,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_upload_queue_batch ON upload_queue(batch_id);
CREATE INDEX IF NOT EXISTS idx_upload_queue_status ON upload_queue(status);
CREATE INDEX IF NOT EXISTS idx_upload_queue_position ON upload_queue(position);

-- Migration: Batch Upload Table
CREATE TABLE IF NOT EXISTS upload_batches (
  id TEXT PRIMARY KEY,
  vendor_id TEXT DEFAULT 'default',
  
  -- Stats
  total_files INTEGER DEFAULT 0,
  completed_files INTEGER DEFAULT 0,
  failed_files INTEGER DEFAULT 0,
  
  -- Settings
  concurrency INTEGER DEFAULT 3,
  
  -- Status
  status TEXT DEFAULT 'processing',  -- processing, completed, partial, failed
  
  -- Timestamps
  created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_upload_batches_status ON upload_batches(status);
CREATE INDEX IF NOT EXISTS idx_upload_batches_created ON upload_batches(created_at);
