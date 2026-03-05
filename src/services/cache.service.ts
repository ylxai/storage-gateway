/**
 * Cache Service
 * Cloudflare KV-based caching for frequently accessed data
 */

import { Env, Account, FileRecord } from '../types';

export interface CacheConfig {
  ttl: {
    fileMetadata: number;    // 1 hour
    accounts: number;        // 30 minutes  
    apiKeys: number;         // 15 minutes
    routingRules: number;    // 1 hour
  };
}

const DEFAULT_CACHE_CONFIG: CacheConfig = {
  ttl: {
    fileMetadata: 3600,      // 1 hour
    accounts: 1800,          // 30 minutes
    apiKeys: 900,            // 15 minutes
    routingRules: 3600,      // 1 hour
  },
};

export class CacheService {
  private kv: KVNamespace;
  private config: CacheConfig;

  constructor(kv: KVNamespace, config?: Partial<CacheConfig>) {
    this.kv = kv;
    this.config = { ...DEFAULT_CACHE_CONFIG, ...config };
  }

  // ============================================
  // File Metadata Caching
  // ============================================

  async getFileMetadata(key: string): Promise<FileRecord | null> {
    try {
      const cached = await this.kv.get(`file:${key}`, 'json');
      return cached as FileRecord | null;
    } catch {
      return null;
    }
  }

  async setFileMetadata(key: string, file: FileRecord): Promise<void> {
    try {
      await this.kv.put(
        `file:${key}`,
        JSON.stringify(file),
        { expirationTtl: this.config.ttl.fileMetadata }
      );
    } catch (error) {
      console.warn('Cache set failed for file:', key, error);
    }
  }

  async deleteFileMetadata(key: string): Promise<void> {
    try {
      await this.kv.delete(`file:${key}`);
    } catch (error) {
      console.warn('Cache delete failed for file:', key, error);
    }
  }

  // ============================================
  // Account Caching
  // ============================================

  async getAccount(accountId: string): Promise<Account | null> {
    try {
      const cached = await this.kv.get(`account:${accountId}`, 'json');
      return cached as Account | null;
    } catch {
      return null;
    }
  }

  async setAccount(account: Account): Promise<void> {
    try {
      // Mask credentials in cache for security
      const cachedAccount = {
        ...account,
        credentials: this.maskCredentials(account.credentials),
      };
      
      await this.kv.put(
        `account:${account.id}`,
        JSON.stringify(cachedAccount),
        { expirationTtl: this.config.ttl.accounts }
      );
    } catch (error) {
      console.warn('Cache set failed for account:', account.id, error);
    }
  }

  async deleteAccount(accountId: string): Promise<void> {
    try {
      await this.kv.delete(`account:${accountId}`);
    } catch (error) {
      console.warn('Cache delete failed for account:', accountId, error);
    }
  }

  async getAccountsByVendor(vendorId: string): Promise<Account[] | null> {
    try {
      const cached = await this.kv.get(`accounts:vendor:${vendorId}`, 'json');
      return cached as Account[] | null;
    } catch {
      return null;
    }
  }

  async setAccountsByVendor(vendorId: string, accounts: Account[]): Promise<void> {
    try {
      const cachedAccounts = accounts.map(account => ({
        ...account,
        credentials: this.maskCredentials(account.credentials),
      }));

      await this.kv.put(
        `accounts:vendor:${vendorId}`,
        JSON.stringify(cachedAccounts),
        { expirationTtl: this.config.ttl.accounts }
      );
    } catch (error) {
      console.warn('Cache set failed for vendor accounts:', vendorId, error);
    }
  }

  // ============================================
  // API Key Caching
  // ============================================

  async getApiKey(keyHash: string): Promise<any | null> {
    try {
      const cached = await this.kv.get(`apikey:${keyHash}`, 'json');
      return cached;
    } catch {
      return null;
    }
  }

  async setApiKey(keyHash: string, keyData: any): Promise<void> {
    try {
      await this.kv.put(
        `apikey:${keyHash}`,
        JSON.stringify(keyData),
        { expirationTtl: this.config.ttl.apiKeys }
      );
    } catch (error) {
      console.warn('Cache set failed for API key:', keyHash, error);
    }
  }

  async deleteApiKey(keyHash: string): Promise<void> {
    try {
      await this.kv.delete(`apikey:${keyHash}`);
    } catch (error) {
      console.warn('Cache delete failed for API key:', keyHash, error);
    }
  }

  // ============================================
  // Routing Rules Caching
  // ============================================

  async getRoutingRules(vendorId?: string): Promise<any[] | null> {
    try {
      const key = vendorId ? `rules:vendor:${vendorId}` : 'rules:global';
      const cached = await this.kv.get(key, 'json');
      return cached as any[] | null;
    } catch {
      return null;
    }
  }

  async setRoutingRules(rules: any[], vendorId?: string): Promise<void> {
    try {
      const key = vendorId ? `rules:vendor:${vendorId}` : 'rules:global';
      await this.kv.put(
        key,
        JSON.stringify(rules),
        { expirationTtl: this.config.ttl.routingRules }
      );
    } catch (error) {
      console.warn('Cache set failed for routing rules:', vendorId, error);
    }
  }

  // ============================================
  // Cache Invalidation
  // ============================================

  async invalidateVendor(vendorId: string): Promise<void> {
    try {
      await Promise.all([
        this.kv.delete(`accounts:vendor:${vendorId}`),
        this.kv.delete(`rules:vendor:${vendorId}`),
      ]);
    } catch (error) {
      console.warn('Cache invalidation failed for vendor:', vendorId, error);
    }
  }

  async invalidateAll(): Promise<void> {
    // KV doesn't have bulk delete, so we rely on TTL expiration
    console.log('Cache invalidation: relying on TTL expiration');
  }

  // ============================================
  // Utilities
  // ============================================

  private maskCredentials(credentials: any): any {
    const masked = { ...credentials };
    
    // Mask sensitive fields
    if (masked.apiSecret) masked.apiSecret = '***';
    if (masked.secretAccessKey) masked.secretAccessKey = '***';
    if (masked.apiKey && masked.apiKey.length > 8) {
      masked.apiKey = '***' + masked.apiKey.slice(-4);
    }
    
    return masked;
  }

  // Cache statistics
  async getStats(): Promise<any> {
    // KV doesn't provide detailed stats, return basic info
    return {
      provider: 'Cloudflare KV',
      ttl: this.config.ttl,
      note: 'Detailed stats not available in KV',
    };
  }
}

// ============================================
// Cache-aware Database Functions
// ============================================

export async function getCachedFileByKey(
  cache: CacheService,
  db: D1Database,
  key: string
): Promise<FileRecord | null> {
  // Try cache first
  let file = await cache.getFileMetadata(key);
  if (file) return file;

  // Fallback to database
  const result = await db.prepare('SELECT * FROM files WHERE key = ?').bind(key).first();
  if (!result) return null;

  file = {
    id: result.id as string,
    key: result.key as string,
    url: result.url as string,
    thumbnailUrl: result.thumbnail_url as string,
    originalUrl: result.original_url as string,
    provider: result.provider as any,
    accountId: result.account_id as string,
    size: result.size as number,
    contentType: result.content_type as string,
    uploadedAt: result.uploaded_at as number,
  };

  // Cache for next time
  await cache.setFileMetadata(key, file);
  return file;
}

export async function getCachedAccount(
  cache: CacheService,
  db: D1Database,
  accountId: string
): Promise<Account | null> {
  // Try cache first (but credentials are masked)
  let account = await cache.getAccount(accountId);
  if (account && !this.isCredentialsMasked(account.credentials)) {
    return account;
  }

  // Fallback to database for full credentials
  const result = await db.prepare('SELECT * FROM accounts WHERE id = ?').bind(accountId).first();
  if (!result) return null;

  account = {
    id: result.id as string,
    vendorId: result.vendor_id as string,
    provider: result.provider as any,
    name: result.name as string,
    credentials: JSON.parse(result.credentials as string),
    priority: result.priority as number,
    isDefault: Boolean(result.is_default),
    isActive: Boolean(result.is_active),
    storageLimit: result.storage_limit as number,
    storageUsed: result.storage_used as number,
    createdAt: result.created_at as number,
    updatedAt: result.updated_at as number,
  };

  // Don't cache full credentials for security
  return account;
}

function isCredentialsMasked(credentials: any): boolean {
  return credentials.apiSecret === '***' || credentials.secretAccessKey === '***';
}
