-- Migration: Add vendor_id for multi-tenant support
-- Run this to update existing schema

-- Add vendor_id column to accounts
ALTER TABLE accounts ADD COLUMN vendor_id TEXT;

-- Add vendor_id column to routing_rules
ALTER TABLE routing_rules ADD COLUMN vendor_id TEXT;

-- Add vendor_id column to files
ALTER TABLE files ADD COLUMN vendor_id TEXT;

-- Create indexes for vendor_id
CREATE INDEX IF NOT EXISTS idx_accounts_vendor ON accounts(vendor_id);
CREATE INDEX IF NOT EXISTS idx_routing_rules_vendor ON routing_rules(vendor_id);
CREATE INDEX IF NOT EXISTS idx_files_vendor ON files(vendor_id);

-- Update unique constraint for default account per vendor per provider
-- Each vendor can only have one default account per provider
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_vendor_default 
  ON accounts(vendor_id, provider) 
  WHERE is_default = 1;
