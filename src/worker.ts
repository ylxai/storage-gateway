/**
 * Storage Gateway Worker
 * Multi-provider storage with S3-compatible API
 * 
 * Refactored version - handlers and services moved to separate modules
 */

import { getCorsHeaders, securityHeaders, isPublicEndpoint } from './security';
import { authMiddleware } from './middleware/auth.middleware';
import { rateLimitMiddleware } from './middleware/ratelimit.middleware';

import {
  handleAccounts,
  handleApiKeys,
  handleStats,
  handleSettings,
  handleTestConnection,
  handleBatchUpload,
  handleQueueStatus,
  handleUpload,
  handleFile,
  handleFileDelete,
  handleDownloadOriginal,
  handleMultipartInit,
  handleMultipartStatus,
  handleMultipartUploadPart,
  handleMultipartComplete,
  handleMultipartAbort,
  handleRules,
  handlePresignedUrl,
  handleConfirmUpload,
  handleBatchPresignedUrl,
  handleBatchConfirmUpload,
  handleCachedFile,
  handleCachedFileDelete,
  handleCacheInvalidate,
  handleCacheStats,
  handlePresignedDownload,
  handleBatchPresignedDownload,
} from './handlers';

import { jsonError } from './utils/response';

import type { Env } from './types';

// ============================================
// Main Worker Entry
// ============================================

export default {
  async fetch(request: Request, env: Env, ctx: any): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Handle CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: getCorsHeaders(request, env.ALLOWED_ORIGINS || '*'),
      });
    }

    try {
      // Security middleware (rate limit + auth)
      const rateLimitResult = await rateLimitMiddleware(request, env, path, method);
      if (rateLimitResult) return rateLimitResult;

      const authResult = await authMiddleware(request, env, path, method);
      if (authResult) return authResult;

      // Route API endpoints
      const response = await routeRequest(request, env, url, path, method, ctx);

      // Add CORS and security headers
      const newHeaders = new Headers(response.headers);
      Object.entries(getCorsHeaders(request, env.ALLOWED_ORIGINS || '*')).forEach(([k, v]) =>
        newHeaders.set(k, v)
      );
      Object.entries(securityHeaders).forEach(([k, v]) => newHeaders.set(k, v));

      return new Response(response.body, {
        status: response.status,
        headers: newHeaders,
      });
    } catch (error) {
      console.error('Worker error:', error);
      return jsonError(500, 'Internal server error');
    }
  },
};

// ============================================
// Request Router
// ============================================

async function routeRequest(
  request: Request,
  env: Env,
  url: URL,
  path: string,
  method: string,
  ctx: any
): Promise<Response> {
  // Root & Health
  if (path === '/' && method === 'GET') {
    return handleRoot(env);
  }
  if (path === '/health' && method === 'GET') {
    return jsonResponse({ status: 'ok', timestamp: Date.now() });
  }

  // Account Management
  if (path.startsWith('/accounts')) {
    return handleAccounts(request, env, path, method, url);
  }

  // Routing Rules
  if (path.startsWith('/rules')) {
    return handleRules(request, env, path, method, url);
  }

  // File Upload (Single)
  if (path === '/upload' && method === 'POST') {
    return handleUpload(request, env, url, ctx);
  }

  // Presigned URL
  if (path === '/upload/presigned' && method === 'POST') {
    return handlePresignedUrl(request, env);
  }
  if (path === '/upload/presigned/batch' && method === 'POST') {
    return handleBatchPresignedUrl(request, env);
  }
  if (path === '/upload/confirm' && method === 'POST') {
    return handleConfirmUpload(request, env);
  }
  if (path === '/upload/confirm/batch' && method === 'POST') {
    return handleBatchConfirmUpload(request, env);
  }

  // Batch Upload
  if (path === '/upload/batch' && method === 'POST') {
    return handleBatchUpload(request, env, url, ctx);
  }

  // Batch Queue Status
  if (path.startsWith('/upload/queue/')) {
    return handleQueueStatus(env, path);
  }

  // Multipart Upload
  if (path === '/multipart' && method === 'POST') {
    return handleMultipartInit(request, env);
  }
  if (path.match(/^\/multipart\/[^/]+$/) && method === 'GET') {
    return handleMultipartStatus(env, path);
  }
  if (path.match(/^\/multipart\/[^/]+\/\d+$/) && method === 'PUT') {
    return handleMultipartUploadPart(request, env, path);
  }
  if (path.match(/^\/multipart\/[^/]+\/complete$/) && method === 'POST') {
    return handleMultipartComplete(request, env, path);
  }
  if (path.match(/^\/multipart\/[^/]+$/) && method === 'DELETE') {
    return handleMultipartAbort(env, path);
  }

  // File Operations (with caching)
  if (path.startsWith('/file/') && method === 'GET') {
    return handleCachedFile(env, path, url);
  }
  if (path.startsWith('/file/') && method === 'DELETE') {
    return handleCachedFileDelete(env, path, url);
  }

  // Presigned Downloads (must come before /download/)
  if (path.startsWith('/download/presigned/') && method === 'GET') {
    return handlePresignedDownload(env, path, url);
  }
  if (path === '/download/batch/presigned' && method === 'POST') {
    return handleBatchPresignedDownload(request, env);
  }

  // Original Downloads
  if (path.startsWith('/download/') && method === 'GET') {
    return handleDownloadOriginal(env, path);
  }

  // Cache Management
  if (path === '/cache/invalidate' && method === 'POST') {
    return handleCacheInvalidate(request, env);
  }
  if (path === '/cache/stats' && method === 'GET') {
    return handleCacheStats(env);
  }

  // Stats & Settings
  if (path === '/stats' && method === 'GET') {
    return handleStats(env, url);
  }
  if (path === '/settings' && method === 'GET') {
    return handleSettings(request, env, path, method);
  }
  if (path.startsWith('/test/') && method === 'GET') {
    return handleTestConnection(env, path);
  }

  // API Keys
  if (path.startsWith('/api-keys')) {
    return handleApiKeys(request, env, path, method);
  }

  // Transform (Cloudinary)
  if (path.startsWith('/transform/')) {
    return handleTransform(request, env, path, url);
  }

  // Albums (if needed)
  if (path.startsWith('/albums')) {
    return handleAlbums(request, env, path, method, url);
  }

  return jsonError(404, 'Endpoint not found');
}

// ============================================
// Simple Handlers (inline for brevity)
// ============================================

function handleRoot(env: Env): Response {
  return jsonResponse({
    name: 'Storage Gateway',
    version: '2.6.0-refactored',
    environment: env.ENV || 'production',
    providers: ['cloudinary', 'r2', 'sufy'],
    features: [
      'Multi-provider storage',
      'Auto-failover',
      'Batch upload',
      'Multipart upload',
      'API key authentication',
      'Rate limiting',
    ],
    documentation: '/docs',
  });
}

async function handleTransform(
  request: Request,
  env: Env,
  path: string,
  url: URL
): Promise<Response> {
  // Delegate to Cloudinary provider transform logic
  const key = decodeURIComponent(path.replace('/transform/', ''));
  const options = {
    width: parseInt(url.searchParams.get('w') || '200'),
    height: parseInt(url.searchParams.get('h') || '200'),
    quality: url.searchParams.get('q') || 'auto',
    crop: url.searchParams.get('c') || 'fill',
  };

  // Get file from DB to find cloudinary URL
  const { getFileByKey } = await import('./db');
  const vendorId = url.searchParams.get('vendorId') || 'default';
  const file = await getFileByKey(env.DB, key, vendorId);

  if (!file || !file.thumbnailUrl) {
    return jsonError(404, 'File not found or no thumbnail available');
  }

  // Apply transformations to thumbnail URL
  const transformedUrl = applyCloudinaryTransform(file.thumbnailUrl, options);

  return jsonResponse({
    success: true,
    transformedUrl,
    originalUrl: file.url,
    thumbnailUrl: file.thumbnailUrl,
  });
}

function applyCloudinaryTransform(base_url: string, options: any): string {
  // Parse Cloudinary URL and apply transformations
  const parts = base_url.split('/upload/');
  if (parts.length < 2) return base_url;

  const transformation = [
    options.width ? `w_${options.width}` : '',
    options.height ? `h_${options.height}` : '',
    options.quality ? `q_${options.quality}` : '',
    options.crop ? `c_${options.crop}` : '',
  ]
    .filter(Boolean)
    .join(',');

  return transformation
    ? `${parts[0]}/upload/${transformation}/${parts[1]}`
    : base_url;
}

async function handleAlbums(
  request: Request,
  env: Env,
  path: string,
  method: string,
  url: URL
): Promise<Response> {
  // Placeholder for album functionality
  return jsonResponse({ albums: [], message: 'Album feature coming soon' });
}

// ============================================
// Response Helpers
// ============================================

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
