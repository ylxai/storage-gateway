/**
 * Database Client
 * D1 database wrapper with helper functions
 */

import type { Env, Account, RoutingRule, FileRecord, Album, Credentials, Provider } from '../types';

// ============================================
// Account Queries
// ============================================

export async function getAccounts(db: D1Database, vendorId?: string): Promise<Account[]> {
  let query = 'SELECT * FROM accounts';
  const params: string[] = [];
  
  if (vendorId) {
    query += ' WHERE vendor_id = ?';
    params.push(vendorId);
  }
  
  query += ' ORDER BY priority ASC, created_at DESC';
  
  const stmt = params.length > 0 
    ? db.prepare(query).bind(...params) 
    : db.prepare(query);
  
  const result = await stmt.all<RawAccount>();
  return result.results.map(mapAccount);
}

export async function getAccount(db: D1Database, id: string): Promise<Account | null> {
  const result = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<RawAccount>();
  return result ? mapAccount(result) : null;
}

export async function getDefaultAccount(db: D1Database, vendorId: string, provider?: Provider): Promise<Account | null> {
  let query = 'SELECT * FROM accounts WHERE is_default = 1 AND is_active = 1';
  const params: string[] = [];
  
  // Always filter by vendor_id if provided
  if (vendorId) {
    query += ' AND vendor_id = ?';
    params.push(vendorId);
  }
  
  if (provider) {
    query += ' AND provider = ?';
    params.push(provider);
  }
  
  query += ' ORDER BY priority ASC LIMIT 1';
  
  const stmt = db.prepare(query);
  if (params.length > 0) {
    stmt.bind(...params);
  }
  
  const result = await stmt.first<RawAccount>();
  return result ? mapAccount(result) : null;
}

export async function getActiveAccounts(db: D1Database, vendorId: string, provider?: Provider): Promise<Account[]> {
  let query = 'SELECT * FROM accounts WHERE is_active = 1';
  const params: string[] = [];
  
  // Always filter by vendor_id if provided
  if (vendorId) {
    query += ' AND vendor_id = ?';
    params.push(vendorId);
  }
  
  if (provider) {
    query += ' AND provider = ?';
    params.push(provider);
  }
  
  query += ' ORDER BY priority ASC, created_at DESC';
  
  const stmt = db.prepare(query);
  if (params.length > 0) {
    const result = await stmt.bind(...params).all<RawAccount>();
    return result.results.map(mapAccount);
  }
  
  const result = await stmt.all<RawAccount>();
  return result.results.map(mapAccount);
}

export async function createAccount(db: D1Database, data: {
  id: string;
  vendorId?: string;
  provider: Provider;
  name: string;
  credentials: Credentials;
  isDefault?: boolean;
  isActive?: boolean;
  priority?: number;
  storageLimit?: number;
}): Promise<Account> {
  const now = Math.floor(Date.now() / 1000);
  
  await db.prepare(`
    INSERT INTO accounts (id, vendor_id, provider, name, credentials, is_default, is_active, priority, storage_limit, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    data.id,
    data.vendorId || null,
    data.provider,
    data.name,
    JSON.stringify(data.credentials),
    data.isDefault ? 1 : 0,
    data.isActive !== false ? 1 : 0,
    data.priority || 0,
    data.storageLimit || null,
    now,
    now
  ).run();
  
  // If this is set as default, unset other defaults for same vendor+provider
  if (data.isDefault && data.vendorId) {
    await db.prepare(`
      UPDATE accounts SET is_default = 0 
      WHERE vendor_id = ? AND provider = ? AND id != ?
    `).bind(data.vendorId, data.provider, data.id).run();
  }
  
  return (await getAccount(db, data.id))!;
}

export async function updateAccount(db: D1Database, id: string, data: {
  name?: string;
  credentials?: Partial<Credentials>;
  isDefault?: boolean;
  isActive?: boolean;
  priority?: number;
  storageLimit?: number;
}): Promise<Account | null> {
  const account = await getAccount(db, id);
  if (!account) return null;
  
  const updates: string[] = [];
  const values: any[] = [];
  
  if (data.name !== undefined) {
    updates.push('name = ?');
    values.push(data.name);
  }
  
  if (data.credentials !== undefined) {
    updates.push('credentials = ?');
    values.push(JSON.stringify({ ...account.credentials, ...data.credentials }));
  }
  
  if (data.isDefault !== undefined) {
    updates.push('is_default = ?');
    values.push(data.isDefault ? 1 : 0);
  }
  
  if (data.isActive !== undefined) {
    updates.push('is_active = ?');
    values.push(data.isActive ? 1 : 0);
  }
  
  if (data.priority !== undefined) {
    updates.push('priority = ?');
    values.push(data.priority);
  }
  
  if (data.storageLimit !== undefined) {
    updates.push('storage_limit = ?');
    values.push(data.storageLimit);
  }
  
  if (updates.length === 0) return account;
  
  updates.push('updated_at = ?');
  values.push(Math.floor(Date.now() / 1000));
  values.push(id);
  
  await db.prepare(`UPDATE accounts SET ${updates.join(', ')} WHERE id = ?`).bind(...values).run();
  
  // If this is set as default, unset other defaults for same provider
  if (data.isDefault) {
    await db.prepare(`
      UPDATE accounts SET is_default = 0 WHERE provider = ? AND id != ?
    `).bind(account.provider, id).run();
  }
  
  return getAccount(db, id);
}

export async function deleteAccount(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run();
  return result.meta.changes > 0;
}

export async function updateAccountStorage(db: D1Database, id: string, bytesUsed: number): Promise<void> {
  await db.prepare(`
    UPDATE accounts SET storage_used = storage_used + ?, updated_at = ? WHERE id = ?
  `).bind(bytesUsed, Math.floor(Date.now() / 1000), id).run();
}

/**
 * Get an available account with sufficient storage for the given file size
 * This implements automatic failover when storage is full
 */
export async function getAvailableAccount(
  db: D1Database, 
  vendorId: string, 
  provider: Provider, 
  fileSize: number,
  excludeAccountIds: string[] = []
): Promise<Account | null> {
  // Get all active accounts for this vendor and provider, sorted by priority
  const accounts = await getActiveAccounts(db, vendorId, provider);
  
  // Filter out excluded accounts (already tried and failed)
  const availableAccounts = accounts.filter(acc => 
    !excludeAccountIds.includes(acc.id)
  );
  
  // Find first account with available storage
  for (const account of availableAccounts) {
    // Check if account has enough storage
    if (hasAvailableStorage(account, fileSize)) {
      return account;
    }
  }
  
  // If no account found with explicit limit, return the first one anyway
  // (let the provider handle the quota error, then we can retry with next)
  return availableAccounts[0] || null;
}

/**
 * Get all accounts that can be used for failover (in priority order)
 */
export async function getFailoverAccounts(
  db: D1Database,
  vendorId: string,
  provider: Provider,
  excludeAccountIds: string[] = []
): Promise<Account[]> {
  const accounts = await getActiveAccounts(db, vendorId, provider);
  return accounts.filter(acc => !excludeAccountIds.includes(acc.id));
}

/**
 * Check if account has available storage for the given file size
 */
export function hasAvailableStorage(account: Account, fileSize: number): boolean {
  // If no storage limit is set, assume unlimited
  if (!account.storageLimit) {
    return true;
  }
  
  // Check if there's enough space
  const availableSpace = account.storageLimit - account.storageUsed;
  return availableSpace >= fileSize;
}

/**
 * Check if storage is likely full based on error message
 */
export function isStorageFullError(error: Error): boolean {
  const message = error.message.toLowerCase();
  const storageFullPatterns = [
    'storage quota exceeded',
    'quota exceeded',
    'storage full',
    'out of storage',
    'no space left',
    'insufficient storage',
    'storage limit exceeded',
    'account limit exceeded',
    'disk quota',
    'usage limit',
    'capacity exceeded',
  ];
  
  return storageFullPatterns.some(pattern => message.includes(pattern));
}

// ============================================
// Routing Rule Queries
// ============================================

export async function getRoutingRules(db: D1Database, vendorId?: string): Promise<RoutingRule[]> {
  let query = 'SELECT * FROM routing_rules';
  const params: string[] = [];
  
  if (vendorId) {
    query += ' WHERE vendor_id = ?';
    params.push(vendorId);
  }
  
  query += ' ORDER BY priority ASC, created_at DESC';
  
  const stmt = params.length > 0 
    ? db.prepare(query).bind(...params) 
    : db.prepare(query);
  
  const result = await stmt.all<RawRoutingRule>();
  return result.results.map(mapRoutingRule);
}

export async function getRoutingRule(db: D1Database, id: string): Promise<RoutingRule | null> {
  const result = await db.prepare('SELECT * FROM routing_rules WHERE id = ?').bind(id).first<RawRoutingRule>();
  return result ? mapRoutingRule(result) : null;
}

export async function getEnabledRoutingRules(db: D1Database, vendorId?: string): Promise<RoutingRule[]> {
  let query = 'SELECT * FROM routing_rules WHERE enabled = 1';
  const params: string[] = [];
  
  if (vendorId) {
    query += ' AND vendor_id = ?';
    params.push(vendorId);
  }
  
  query += ' ORDER BY priority ASC';
  
  const stmt = params.length > 0 
    ? db.prepare(query).bind(...params) 
    : db.prepare(query);
  
  const result = await stmt.all<RawRoutingRule>();
  return result.results.map(mapRoutingRule);
}

export async function createRoutingRule(db: D1Database, data: {
  id: string;
  vendorId?: string;
  name: string;
  description?: string;
  condition: any;
  action: any;
  priority?: number;
  enabled?: boolean;
}): Promise<RoutingRule> {
  const now = Math.floor(Date.now() / 1000);
  
  await db.prepare(`
    INSERT INTO routing_rules (id, vendor_id, name, description, condition, action, priority, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    data.id,
    data.vendorId || null,
    data.name,
    data.description || null,
    JSON.stringify(data.condition),
    JSON.stringify(data.action),
    data.priority || 100,
    data.enabled !== false ? 1 : 0,
    now,
    now
  ).run();
  
  return (await getRoutingRule(db, data.id))!;
}

export async function updateRoutingRule(db: D1Database, id: string, data: {
  name?: string;
  description?: string;
  condition?: any;
  action?: any;
  priority?: number;
  enabled?: boolean;
}): Promise<RoutingRule | null> {
  const rule = await getRoutingRule(db, id);
  if (!rule) return null;
  
  const updates: string[] = [];
  const values: any[] = [];
  
  if (data.name !== undefined) {
    updates.push('name = ?');
    values.push(data.name);
  }
  
  if (data.description !== undefined) {
    updates.push('description = ?');
    values.push(data.description);
  }
  
  if (data.condition !== undefined) {
    updates.push('condition = ?');
    values.push(JSON.stringify(data.condition));
  }
  
  if (data.action !== undefined) {
    updates.push('action = ?');
    values.push(JSON.stringify(data.action));
  }
  
  if (data.priority !== undefined) {
    updates.push('priority = ?');
    values.push(data.priority);
  }
  
  if (data.enabled !== undefined) {
    updates.push('enabled = ?');
    values.push(data.enabled ? 1 : 0);
  }
  
  if (updates.length === 0) return rule;
  
  updates.push('updated_at = ?');
  values.push(Math.floor(Date.now() / 1000));
  values.push(id);
  
  await db.prepare(`UPDATE routing_rules SET ${updates.join(', ')} WHERE id = ?`).bind(...values).run();
  
  return getRoutingRule(db, id);
}

export async function deleteRoutingRule(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM routing_rules WHERE id = ?').bind(id).run();
  return result.meta.changes > 0;
}

// ============================================
// File Queries
// ============================================

export async function getFile(db: D1Database, id: string): Promise<FileRecord | null> {
  const result = await db.prepare('SELECT * FROM files WHERE id = ?').bind(id).first<RawFileRecord>();
  return result ? mapFileRecord(result) : null;
}

export async function getFileByKey(db: D1Database, key: string, vendorId?: string): Promise<FileRecord | null> {
  // Since vendor_id is in accounts table, we join to filter by vendor if provided
  let query = 'SELECT f.* FROM files f';
  const bindings: any[] = [];

  if (vendorId && vendorId !== 'default') {
    query += ' JOIN accounts a ON f.account_id = a.id WHERE f.key = ? AND (a.vendor_id = ? OR a.vendor_id IS NULL)';
    bindings.push(key, vendorId);
  } else {
    query += ' WHERE f.key = ?';
    bindings.push(key);
  }

  const result = await db.prepare(query).bind(...bindings).first<RawFileRecord>();
  return result ? mapFileRecord(result) : null;
}

export async function getFilesByAccount(db: D1Database, accountId: string, limit = 100, offset = 0): Promise<FileRecord[]> {
  const result = await db.prepare('SELECT * FROM files WHERE account_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    .bind(accountId, limit, offset)
    .all<RawFileRecord>();
  return result.results.map(mapFileRecord);
}

export async function createFileRecord(db: D1Database, data: {
  id: string;
  key: string;
  accountId: string;
  provider: Provider;
  filename: string;
  size: number;
  contentType: string;
  width?: number;
  height?: number;
  url: string;
  thumbnailUrl?: string;
  originalUrl?: string;
  transformOptions?: any;
  backupAccountId?: string;
  backupUrl?: string;
  backupStatus?: string;
  metadata?: any;
}): Promise<FileRecord> {
  const now = Math.floor(Date.now() / 1000);
  
  await db.prepare(`
    INSERT INTO files (id, key, account_id, provider, filename, size, content_type, width, height, url, thumbnail_url, original_url, transform_options, backup_account_id, backup_url, backup_status, metadata, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    data.id,
    data.key,
    data.accountId,
    data.provider,
    data.filename,
    data.size,
    data.contentType,
    data.width || null,
    data.height || null,
    data.url,
    data.thumbnailUrl || null,
    data.originalUrl || null,
    data.transformOptions ? JSON.stringify(data.transformOptions) : null,
    data.backupAccountId || null,
    data.backupUrl || null,
    data.backupStatus || 'none',
    data.metadata ? JSON.stringify(data.metadata) : null,
    now,
    now
  ).run();
  
  // Update account storage
  await updateAccountStorage(db, data.accountId, data.size);
  
  return (await getFile(db, data.id))!;
}

export async function updateFileRecord(db: D1Database, id: string, data: Partial<FileRecord>): Promise<FileRecord | null> {
  const file = await getFile(db, id);
  if (!file) return null;
  
  const updates: string[] = [];
  const values: any[] = [];
  
  const allowedFields = ['filename', 'size', 'width', 'height', 'url', 'thumbnailUrl', 'transformOptions', 'backupAccountId', 'backupUrl', 'backupStatus', 'metadata', 'lastAccessedAt'] as const;
  
  for (const field of allowedFields) {
    if (data[field] !== undefined) {
      const columnName = field.replace(/([A-Z])/g, '_$1').toLowerCase();
      updates.push(`${columnName} = ?`);
      
      if (field === 'transformOptions' || field === 'metadata') {
        values.push(JSON.stringify(data[field]));
      } else {
        values.push(data[field]);
      }
    }
  }
  
  if (updates.length === 0) return file;
  
  updates.push('updated_at = ?');
  values.push(Math.floor(Date.now() / 1000));
  values.push(id);
  
  await db.prepare(`UPDATE files SET ${updates.join(', ')} WHERE id = ?`).bind(...values).run();
  
  return getFile(db, id);
}

export async function deleteFileRecord(db: D1Database, id: string): Promise<boolean> {
  const file = await getFile(db, id);
  if (!file) return false;
  
  const result = await db.prepare('DELETE FROM files WHERE id = ?').bind(id).run();
  
  if (result.meta.changes > 0) {
    // Update account storage
    await updateAccountStorage(db, file.accountId, -file.size);
  }
  
  return result.meta.changes > 0;
}

// ============================================
// Settings Queries
// ============================================

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const result = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return result?.value || null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = ?
  `).bind(key, value, Math.floor(Date.now() / 1000), value, Math.floor(Date.now() / 1000)).run();
}

// ============================================
// Mappers
// ============================================

interface RawAccount {
  id: string;
  vendor_id: string | null;
  provider: string;
  name: string;
  credentials: string;
  is_default: number;
  is_active: number;
  priority: number;
  storage_used: number;
  storage_limit: number | null;
  created_at: number;
  updated_at: number;
}

function mapAccount(raw: RawAccount): Account {
  return {
    id: raw.id,
    vendorId: raw.vendor_id || undefined,
    provider: raw.provider as Provider,
    name: raw.name,
    credentials: JSON.parse(raw.credentials),
    isDefault: raw.is_default === 1,
    isActive: raw.is_active === 1,
    priority: raw.priority,
    storageUsed: raw.storage_used,
    storageLimit: raw.storage_limit || undefined,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

interface RawRoutingRule {
  id: string;
  vendor_id: string | null;
  name: string;
  description: string | null;
  condition: string;
  action: string;
  priority: number;
  enabled: number;
  created_at: number;
  updated_at: number;
}

function mapRoutingRule(raw: RawRoutingRule): RoutingRule {
  return {
    id: raw.id,
    vendorId: raw.vendor_id || undefined,
    name: raw.name,
    description: raw.description || undefined,
    condition: JSON.parse(raw.condition),
    action: JSON.parse(raw.action),
    priority: raw.priority,
    enabled: raw.enabled === 1,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

interface RawFileRecord {
  id: string;
  key: string;
  account_id: string;
  provider: string;
  filename: string;
  size: number;
  content_type: string;
  width: number | null;
  height: number | null;
  url: string;
  thumbnail_url: string | null;
  original_url: string | null;
  transform_options: string | null;
  backup_account_id: string | null;
  backup_url: string | null;
  backup_status: string;
  metadata: string | null;
  created_at: number;
  updated_at: number;
  last_accessed_at: number | null;
}

function mapFileRecord(raw: RawFileRecord): FileRecord {
  return {
    id: raw.id,
    key: raw.key,
    accountId: raw.account_id,
    provider: raw.provider as Provider,
    filename: raw.filename,
    size: raw.size,
    contentType: raw.content_type,
    width: raw.width || undefined,
    height: raw.height || undefined,
    url: raw.url,
    thumbnailUrl: raw.thumbnail_url || undefined,
    originalUrl: raw.original_url || undefined,
    transformOptions: raw.transform_options ? JSON.parse(raw.transform_options) : undefined,
    backupAccountId: raw.backup_account_id || undefined,
    backupUrl: raw.backup_url || undefined,
    backupStatus: raw.backup_status as any,
    metadata: raw.metadata ? JSON.parse(raw.metadata) : undefined,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    lastAccessedAt: raw.last_accessed_at || undefined,
  };
}
