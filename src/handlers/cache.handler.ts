/**
 * Cached File Handler
 * File operations with KV caching layer
 */

import { Env } from '../types';
import { jsonResponse, jsonError } from '../utils/response';
import { CacheService, getCachedFileByKey } from '../services/cache.service';
import { getFileByKey, deleteFileRecord } from '../db';
import { createProviderInstance } from '../services/storage.service';

/**
 * GET /file/:key - Get file info (cached)
 */
export async function handleCachedFile(env: Env, path: string, url: URL): Promise<Response> {
  try {
    const key = decodeURIComponent(path.replace('/file/', ''));
    const cache = new CacheService(env.CACHE);

    // Try cache first, fallback to DB
    const file = await getCachedFileByKey(cache, env.DB, key);
    
    if (!file) {
      return jsonError(404, 'File not found');
    }

    // Add cache hit indicator
    return jsonResponse({
      success: true,
      file,
      cached: true,
    });
  } catch (error: any) {
    console.error('Get file failed:', error);
    return jsonError(500, error.message || 'Failed to get file');
  }
}

/**
 * DELETE /file/:key - Delete file (with cache invalidation)
 */
export async function handleCachedFileDelete(env: Env, path: string, url: URL): Promise<Response> {
  try {
    const key = decodeURIComponent(path.replace('/file/', ''));
    const vendorId = url.searchParams.get('vendorId') || 'default';
    const cache = new CacheService(env.CACHE);

    // Get file info first (for provider cleanup)
    const file = await getCachedFileByKey(cache, env.DB, key);
    if (!file) {
      return jsonError(404, 'File not found');
    }

    // Delete from provider
    const account = await getCachedAccount(cache, env.DB, file.accountId);
    if (account) {
      try {
        const provider = await createProviderInstance(account, env);
        await provider.delete(key);
      } catch (error) {
        console.warn('Provider delete failed:', error);
      }
    }

    // Delete from database
    await deleteFileRecord(env.DB, key);

    // Invalidate cache
    await cache.deleteFileMetadata(key);

    return jsonResponse({
      success: true,
      message: 'File deleted successfully',
      key,
    });
  } catch (error: any) {
    console.error('Delete file failed:', error);
    return jsonError(500, error.message || 'Failed to delete file');
  }
}

/**
 * POST /cache/invalidate - Manual cache invalidation (admin only)
 */
export async function handleCacheInvalidate(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as {
      type: 'file' | 'account' | 'vendor' | 'all';
      key?: string;
      vendorId?: string;
    };

    const cache = new CacheService(env.CACHE);

    switch (body.type) {
      case 'file':
        if (!body.key) return jsonError(400, 'Missing key for file invalidation');
        await cache.deleteFileMetadata(body.key);
        break;

      case 'account':
        if (!body.key) return jsonError(400, 'Missing key for account invalidation');
        await cache.deleteAccount(body.key);
        break;

      case 'vendor':
        if (!body.vendorId) return jsonError(400, 'Missing vendorId for vendor invalidation');
        await cache.invalidateVendor(body.vendorId);
        break;

      case 'all':
        await cache.invalidateAll();
        break;

      default:
        return jsonError(400, 'Invalid invalidation type');
    }

    return jsonResponse({
      success: true,
      message: `Cache invalidated: ${body.type}`,
      type: body.type,
      key: body.key,
      vendorId: body.vendorId,
    });
  } catch (error: any) {
    console.error('Cache invalidation failed:', error);
    return jsonError(500, error.message || 'Failed to invalidate cache');
  }
}

/**
 * GET /cache/stats - Cache statistics (admin only)
 */
export async function handleCacheStats(env: Env): Promise<Response> {
  try {
    const cache = new CacheService(env.CACHE);
    const stats = await cache.getStats();

    return jsonResponse({
      success: true,
      cache: stats,
    });
  } catch (error: any) {
    console.error('Cache stats failed:', error);
    return jsonError(500, error.message || 'Failed to get cache stats');
  }
}

// Import getCachedAccount from cache service
async function getCachedAccount(cache: CacheService, db: D1Database, accountId: string) {
  // Try cache first (but credentials are masked)
  let account = await cache.getAccount(accountId);
  if (account && !isCredentialsMasked(account.credentials)) {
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

  return account;
}

function isCredentialsMasked(credentials: any): boolean {
  return credentials.apiSecret === '***' || credentials.secretAccessKey === '***';
}
