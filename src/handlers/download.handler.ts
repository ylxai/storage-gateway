/**
 * Presigned Download Handler
 */

import { Env } from '../types';
import { jsonResponse, jsonError } from '../utils/response';
import { getCachedFileByKey } from '../services/cache.service';
import { CacheService } from '../services/cache.service';
import { getAccount } from '../db';
import { generateR2PresignedDownloadUrl, generateSufyPresignedDownloadUrl } from '../services/presigned.service';

/**
 * GET /download/presigned/:key - Generate presigned download URL
 */
export async function handlePresignedDownload(env: Env, path: string, url: URL): Promise<Response> {
  try {
    const key = decodeURIComponent(path.replace('/download/presigned/', ''));
    const expiresIn = parseInt(url.searchParams.get('expires') || '3600');
    const cache = new CacheService(env.CACHE);

    // Get file info (cached)
    const file = await getCachedFileByKey(cache, env.DB, key);
    if (!file) {
      return jsonError(404, 'File not found');
    }

    // Get account info for the file
    const account = await getAccount(env.DB, file.accountId);
    if (!account) {
      return jsonError(404, 'Account not found');
    }

    let downloadUrl: string;

    // Generate presigned download URL based on provider
    switch (file.provider) {
      case 'r2':
        downloadUrl = await generateR2PresignedDownloadUrl(account, key, expiresIn);
        break;
      
      case 'sufy':
        downloadUrl = await generateSufyPresignedDownloadUrl(account, key, expiresIn);
        break;
      
      case 'cloudinary':
        // Cloudinary doesn't need presigned URLs, use direct URL with attachment
        const creds = account.credentials as any;
        downloadUrl = `https://res.cloudinary.com/${creds.cloudName}/image/upload/fl_attachment/${file.key}`;
        break;
      
      default:
        return jsonError(400, `Presigned download not supported for provider: ${file.provider}`);
    }

    return jsonResponse({
      success: true,
      file: {
        key: file.key,
        filename: file.key.split('/').pop(),
        size: file.size,
        contentType: file.contentType,
        provider: file.provider,
      },
      download: {
        url: downloadUrl,
        expiresIn,
        expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
        method: 'GET',
      },
      note: file.provider === 'r2' ? 'No egress fee for R2 downloads' : undefined,
    });
  } catch (error: any) {
    console.error('Presigned download failed:', error);
    return jsonError(500, error.message || 'Failed to generate presigned download URL');
  }
}

/**
 * GET /download/batch/presigned - Generate multiple presigned download URLs
 */
export async function handleBatchPresignedDownload(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as {
      keys: string[];
      expiresIn?: number;
    };

    if (!body.keys || !Array.isArray(body.keys) || body.keys.length === 0) {
      return jsonError(400, 'Missing or invalid keys array');
    }

    if (body.keys.length > 50) {
      return jsonError(400, 'Maximum 50 files per batch');
    }

    const expiresIn = body.expiresIn || 3600;
    const cache = new CacheService(env.CACHE);

    // Process all files
    const results = await Promise.all(
      body.keys.map(async (key) => {
        try {
          // Get file info
          const file = await getCachedFileByKey(cache, env.DB, key);
          if (!file) {
            return { key, success: false, error: 'File not found' };
          }

          // Get account info
          const account = await getAccount(env.DB, file.accountId);
          if (!account) {
            return { key, success: false, error: 'Account not found' };
          }

          let downloadUrl: string;

          // Generate presigned URL
          switch (file.provider) {
            case 'r2':
              downloadUrl = await generateR2PresignedDownloadUrl(account, key, expiresIn);
              break;
            
            case 'sufy':
              downloadUrl = await generateSufyPresignedDownloadUrl(account, key, expiresIn);
              break;
            
            case 'cloudinary':
              const creds = account.credentials as any;
              downloadUrl = `https://res.cloudinary.com/${creds.cloudName}/image/upload/fl_attachment/${file.key}`;
              break;
            
            default:
              return { key, success: false, error: `Unsupported provider: ${file.provider}` };
          }

          return {
            key,
            success: true,
            file: {
              filename: file.key.split('/').pop(),
              size: file.size,
              contentType: file.contentType,
              provider: file.provider,
            },
            download: {
              url: downloadUrl,
              expiresIn,
              expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
            },
          };
        } catch (error: any) {
          return { key, success: false, error: error.message };
        }
      })
    );

    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    return jsonResponse({
      success: failed === 0,
      total: results.length,
      successful,
      failed,
      downloads: results,
      expiresIn,
    });
  } catch (error: any) {
    console.error('Batch presigned download failed:', error);
    return jsonError(500, error.message || 'Failed to generate presigned download URLs');
  }
}
