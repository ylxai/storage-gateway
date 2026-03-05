-- Migration: Add original_url for R2 backup
-- This field stores the R2 URL for original file downloads

-- Add original_url column to files table
ALTER TABLE files ADD COLUMN original_url TEXT;

-- Create index for original_url
CREATE INDEX IF NOT EXISTS idx_files_original_url ON files(original_url);
