/**
 * Storage Gateway Worker
 * Multi-provider storage with S3-compatible API
 */

import { 
  getAccounts, 
  getAccount, 
  createAccount, 
  updateAccount, 
  deleteAccount,
  getActiveAccounts,
  getDefaultAccount,
  getAvailableAccount,
  hasAvailableStorage,
  isStorageFullError,
  getRoutingRules,
  getEnabledRoutingRules,
  createRoutingRule,
  updateRoutingRule,
  deleteRoutingRule,
  createFileRecord,
  getFileByKey,
  deleteFileRecord,
  getSetting,
  setSetting,
} from './db';

import { CloudinaryProvider } from './providers/cloudinary';
import { R2Provider } from './providers/r2';
import { SufyProvider } from './providers/sufy';

import { 
  validateApiKey,
  generateApiKey,
  hasPermission,
  isPublicEndpoint,
  requiresWritePermission,
  requiresAdminPermission,
  encryptCredentials,
  decryptCredentials,
  sanitizePath,
  sanitizeFilename,
  isValidProvider,
  validateCredentials,
  checkRateLimit,
  getRateLimitForEndpoint,
  getCorsHeaders,
  securityHeaders,
  maskAccountCredentials,
  isValidRedirectUrl,
  validateFileContent,
  logAuditEvent,
  extractRequestInfo,
  validateStringInput,
  validateIntegerInput,
  RATE_LIMIT_PRESETS,
} from './security';

import type { 
  Env, 
  Account, 
  UploadResult, 
  TransformOptions,
  Credentials,
  Provider,
  FileType,
  RoutingCondition,
} from './types';

import { detectFileType, getMimeType } from './types';

// ============================================
// Constants
// ============================================

const MAX_FILE_SIZE = 150 * 1024 * 1024; // 150MB
const DEFAULT_RATE_LIMIT = 100;
const DEFAULT_RATE_WINDOW = 60000;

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
        headers: getCorsHeaders(request, env.ALLOWED_ORIGINS || '*')
      });
    }

    try {
      // Security middleware
      const securityResult = await securityMiddleware(request, env, path, method);
      if (securityResult) {
        return securityResult;
      }

      // Route API endpoints
      const response = await routeRequest(request, env, url, path, method, ctx);
      
      // Add CORS and security headers
      const newHeaders = new Headers(response.headers);
      Object.entries(getCorsHeaders(request, env.ALLOWED_ORIGINS || '*')).forEach(([k, v]) => newHeaders.set(k, v));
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
// Security Middleware
// ============================================

async function securityMiddleware(
  request: Request, 
  env: Env, 
  path: string, 
  method: string
): Promise<Response | null> {
  // Skip auth for public endpoints
  if (isPublicEndpoint(path, method)) {
    return null;
  }
  
  // Get client identifier for rate limiting
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rateLimitKey = `${clientIp}:${path}`;
  
  // Get endpoint-specific rate limit
  const rateLimit = checkRateLimit(
    rateLimitKey,
    getRateLimitForEndpoint(path, method)
  );
  
  if (!rateLimit.allowed) {
    // Log rate limit exceeded
    const requestInfo = extractRequestInfo(request);
    await logAuditEvent(env.DB, {
      action: 'rate_limit_exceeded',
      resourceType: 'system',
      details: { path, method, resetAt: rateLimit.resetAt },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    
    return jsonError(429, 'Rate limit exceeded. Please try again later.', {
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(rateLimit.resetAt),
    });
  }
  
  // Get API key from header
  const apiKey = request.headers.get('x-api-key') || 
                 request.headers.get('Authorization')?.replace('Bearer ', '') || 
                 null;
  
  // For development, allow master API key from env
  if (env.ENV === 'development' && env.API_KEY && apiKey === env.API_KEY) {
    return null;
  }
  
  // Validate API key
  const keyInfo = await validateApiKey(env.DB, apiKey || '');
  
  if (!keyInfo) {
    // Log auth failure
    const requestInfo = extractRequestInfo(request);
    await logAuditEvent(env.DB, {
      action: 'auth_failure',
      resourceType: 'auth',
      details: { path, method, reason: 'invalid_api_key' },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    
    return jsonError(401, 'Invalid or missing API key');
  }
  
  // Check permissions
  if (requiresAdminPermission(path, method) && !hasPermission(keyInfo, 'admin')) {
    await logAuditEvent(env.DB, {
      action: 'auth_failure',
      resourceType: 'auth',
      accountId: keyInfo.id,
      details: { path, method, reason: 'insufficient_permissions', required: 'admin' },
      ipAddress: extractRequestInfo(request).ipAddress,
      userAgent: extractRequestInfo(request).userAgent,
    });
    
    return jsonError(403, 'Admin permission required');
  }
  
  if (requiresWritePermission(path, method) && !hasPermission(keyInfo, 'write')) {
    await logAuditEvent(env.DB, {
      action: 'auth_failure',
      resourceType: 'auth',
      accountId: keyInfo.id,
      details: { path, method, reason: 'insufficient_permissions', required: 'write' },
      ipAddress: extractRequestInfo(request).ipAddress,
      userAgent: extractRequestInfo(request).userAgent,
    });
    
    return jsonError(403, 'Write permission required');
  }
  
  return null; // Allow request
}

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
  // Root endpoint
  if (path === '/' && method === 'GET') {
    return handleRoot(env);
  }

  // Account Management
  if (path.startsWith('/accounts')) {
    return handleAccounts(request, env, path, method, url);
  }

  // Routing Rules
  if (path.startsWith('/rules')) {
    return handleRules(request, env, path, method, url);
  }

  // File Upload
  if (path === '/upload' && method === 'POST') {
    return handleUpload(request, env, url, ctx);
  }

  // Batch Upload (multiple files with queue)
  if (path === '/upload/batch' && method === 'POST') {
    return handleBatchUpload(request, env, url, ctx);
  }

  // Upload Queue Status
  if (path.startsWith('/upload/queue/') && method === 'GET') {
    return handleQueueStatus(env, path);
  }

  // File Download/Get
  if (path.startsWith('/file/')) {
    return handleFile(request, env, path, url, method);
  }

  // Download Original from R2
  if (path.startsWith('/download/')) {
    return handleDownloadOriginal(request, env, path, url);
  }

  // Transform (Cloudinary)
  if (path.startsWith('/transform/')) {
    return handleTransform(request, env, path, url);
  }

  // Albums
  if (path.startsWith('/albums')) {
    return handleAlbums(request, env, path, method);
  }

  // Stats
  if (path === '/stats' && method === 'GET') {
    return handleStats(env, url);
  }

  // Settings
  if (path.startsWith('/settings')) {
    return handleSettings(request, env, path, method);
  }

  // Test connection
  if (path.startsWith('/test/')) {
    return handleTestConnection(env, path);
  }

  // API Keys Management (admin only)
  if (path.startsWith('/api-keys')) {
    return handleApiKeys(request, env, path, method);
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

  return jsonError(404, 'Not found');
}

// ============================================
// Root Endpoint
// ============================================

function handleRoot(env: Env): Response {
  return jsonResponse({
    name: 'Storage Gateway',
    version: '2.5.0',
    description: 'Multi-provider, multi-vendor storage with automatic failover, security, and batch upload',
    endpoints: {
      accounts: {
        list: 'GET /accounts?vendorId=xxx',
        get: 'GET /accounts/:id',
        create: 'POST /accounts (body: {vendorId, provider, name, credentials, storageLimit})',
        update: 'PATCH /accounts/:id',
        delete: 'DELETE /accounts/:id',
        test: 'GET /test/:id',
      },
      rules: {
        list: 'GET /rules?vendorId=xxx',
        get: 'GET /rules/:id',
        create: 'POST /rules (body: {vendorId, name, condition, action})',
        update: 'PATCH /rules/:id',
        delete: 'DELETE /rules/:id',
      },
      files: {
        upload: 'POST /upload (form-data: file, vendorId, folder, backupToR2)',
        batchUpload: 'POST /upload/batch (form-data: files[] or multiple file fields, vendorId, folder, concurrency)',
        queueStatus: 'GET /upload/queue/:batchId',
        get: 'GET /file/:key?vendorId=xxx',
        download: 'GET /download/:key (serves original from R2)',
        delete: 'DELETE /file/:key?vendorId=xxx',
        transform: 'GET /transform/:key?w=300&h=200&fit=crop&format=webp',
      },
      albums: {
        list: 'GET /albums?vendorId=xxx',
        create: 'POST /albums',
        get: 'GET /albums/:id',
        addFile: 'POST /albums/:id/files',
      },
      apiKeys: {
        list: 'GET /api-keys (admin)',
        create: 'POST /api-keys (admin) - body: {name, permissions[], rateLimit}',
        get: 'GET /api-keys/:id (admin)',
        update: 'PATCH /api-keys/:id (admin)',
        delete: 'DELETE /api-keys/:id (admin)',
      },
      stats: 'GET /stats?vendorId=xxx',
      settings: {
        get: 'GET /settings',
        set: 'PUT /settings/:key',
      },
    },
    providers: ['cloudinary', 'r2', 'sufy'],
    authentication: {
      type: 'API Key',
      header: 'x-api-key or Authorization: Bearer <key>',
      permissions: ['read', 'write', 'delete', 'admin'],
    },
    batchUpload: {
      maxFiles: 50,
      maxFileSize: '150MB',
      defaultConcurrency: 3,
      maxConcurrency: 5,
      immediateThreshold: 10,
    },
    security: {
      credentialsEncryption: 'AES-GCM (if ENCRYPTION_KEY env var set)',
      rateLimiting: 'Per-IP, per-endpoint rate limiting',
      cors: 'Configurable via ALLOWED_ORIGINS',
      inputValidation: 'Path sanitization, filename sanitization, credentials validation',
    },
    features: {
      cloudinary: ['upload', 'transform', 'viesus', 'watermark', 'face-crop', 'blur'],
      r2: ['upload', 'download', 'backup', 'cdn', 'original-storage'],
      sufy: ['upload', 'download', 'archive', 'deep-archive', 'tiering'],
      autoFailover: 'Automatic failover to next account when storage is full',
      batchUpload: 'Upload multiple files with concurrent processing and queue',
    },
    flow: {
      singleUpload: 'POST /upload → returns file info immediately',
      batchUpload: 'POST /upload/batch → returns batchId → poll GET /upload/queue/:batchId',
      gallery: 'Display thumbnailUrl (fast, compressed)',
      download: 'GET /download/:key → R2 original (no egress fee)',
    },
  });
}

// ============================================
// Account Management
// ============================================

async function handleAccounts(
  request: Request, 
  env: Env, 
  path: string, 
  method: string,
  url: URL
): Promise<Response> {
  const parts = path.split('/').filter(Boolean);
  const accountId = parts[1];
  const vendorId = url.searchParams.get('vendorId') || undefined;

  // GET /accounts - List accounts (optionally filtered by vendorId)
  if (!accountId && method === 'GET') {
    const accounts = await getAccounts(env.DB, vendorId);
    // Mask credentials in response
    const maskedAccounts = accounts.map(maskAccountCredentials);
    return jsonResponse({ accounts: maskedAccounts, total: accounts.length, vendorId });
  }

  // GET /accounts/:id - Get single account
  if (accountId && method === 'GET') {
    const account = await getAccount(env.DB, accountId);
    if (!account) return jsonError(404, 'Account not found');
    // Mask credentials in response
    return jsonResponse({ account: maskAccountCredentials(account) });
  }

  // POST /accounts - Create account
  if (!accountId && method === 'POST') {
    const body = await request.json() as {
      vendorId?: string;
      provider: Provider;
      name: string;
      credentials: Credentials;
      isDefault?: boolean;
      priority?: number;
      storageLimit?: number;
    };

    // Validate required fields
    if (!body.provider || !body.name || !body.credentials) {
      return jsonError(400, 'Missing required fields: provider, name, credentials');
    }

    // Validate provider
    if (!isValidProvider(body.provider)) {
      return jsonError(400, 'Invalid provider. Must be: cloudinary, r2, or sufy');
    }

    // Validate credentials structure
    const credValidation = validateCredentials(body.provider, body.credentials);
    if (!credValidation.valid) {
      return jsonError(400, `Invalid credentials: ${credValidation.error}`);
    }

    const id = `acc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Encrypt credentials before storing
    let credentialsToStore: Credentials | string = body.credentials;
    if (env.ENCRYPTION_KEY) {
      try {
        credentialsToStore = await encryptCredentials(body.credentials, env.ENCRYPTION_KEY) as unknown as Credentials;
      } catch (error) {
        console.error('Failed to encrypt credentials:', error);
        return jsonError(500, 'Failed to secure credentials');
      }
    }

    const account = await createAccount(env.DB, {
      id,
      vendorId: body.vendorId,
      provider: body.provider,
      name: body.name,
      credentials: credentialsToStore,
      isDefault: body.isDefault,
      priority: body.priority,
      storageLimit: body.storageLimit,
    });

    // Return with masked credentials
    return jsonResponse({ account: maskAccountCredentials(account) }, 201);
  }

  // PATCH /accounts/:id - Update account
  if (accountId && method === 'PATCH') {
    const body = await request.json() as Partial<Account> & { credentials?: Partial<Credentials> };
    
    // If updating credentials, validate and encrypt
    if (body.credentials) {
      const account = await getAccount(env.DB, accountId);
      if (!account) return jsonError(404, 'Account not found');
      
      // Merge with existing credentials
      let existingCreds = account.credentials;
      
      // Decrypt if encrypted
      if (env.ENCRYPTION_KEY && typeof existingCreds === 'string') {
        try {
          existingCreds = await decryptCredentials(existingCreds, env.ENCRYPTION_KEY);
        } catch {
          // Might not be encrypted, use as is
        }
      }
      
      const mergedCreds = { ...existingCreds, ...body.credentials } as Credentials;
      
      // Validate
      const credValidation = validateCredentials(account.provider, mergedCreds);
      if (!credValidation.valid) {
        return jsonError(400, `Invalid credentials: ${credValidation.error}`);
      }
      
      // Encrypt if needed
      if (env.ENCRYPTION_KEY) {
        (body as any).credentials = await encryptCredentials(mergedCreds, env.ENCRYPTION_KEY);
      } else {
        (body as any).credentials = mergedCreds;
      }
    }
    
    const account = await updateAccount(env.DB, accountId, body);
    if (!account) return jsonError(404, 'Account not found');
    
    return jsonResponse({ account: maskAccountCredentials(account) });
  }

  // DELETE /accounts/:id - Delete account
  if (accountId && method === 'DELETE') {
    const deleted = await deleteAccount(env.DB, accountId);
    if (!deleted) return jsonError(404, 'Account not found');
    return jsonResponse({ success: true, message: 'Account deleted' });
  }

  return jsonError(405, 'Method not allowed');
}

// ============================================
// Routing Rules
// ============================================

async function handleRules(
  request: Request, 
  env: Env, 
  path: string, 
  method: string,
  url: URL
): Promise<Response> {
  const parts = path.split('/').filter(Boolean);
  const ruleId = parts[1];
  const vendorId = url.searchParams.get('vendorId') || undefined;

  // GET /rules - List rules (optionally filtered by vendorId)
  if (!ruleId && method === 'GET') {
    const rules = await getRoutingRules(env.DB, vendorId);
    return jsonResponse({ rules, total: rules.length, vendorId });
  }

  // GET /rules/:id - Get single rule
  if (ruleId && method === 'GET') {
    const rules = await getRoutingRules(env.DB);
    const rule = rules.find(r => r.id === ruleId);
    if (!rule) return jsonError(404, 'Rule not found');
    return jsonResponse({ rule });
  }

  // POST /rules - Create rule
  if (!ruleId && method === 'POST') {
    const body = await request.json() as {
      vendorId?: string;
      name: string;
      description?: string;
      condition: RoutingCondition;
      action: any;
      priority?: number;
    };

    if (!body.name || !body.condition || !body.action) {
      return jsonError(400, 'Missing required fields: name, condition, action');
    }

    const id = `rule_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    const rule = await createRoutingRule(env.DB, {
      id,
      vendorId: body.vendorId,
      name: body.name,
      description: body.description,
      condition: body.condition,
      action: body.action,
      priority: body.priority,
    });

    return jsonResponse({ rule }, 201);
  }

  // PATCH /rules/:id - Update rule
  if (ruleId && method === 'PATCH') {
    const body = await request.json() as any;
    
    const rule = await updateRoutingRule(env.DB, ruleId, body);
    if (!rule) return jsonError(404, 'Rule not found');
    
    return jsonResponse({ rule });
  }

  // DELETE /rules/:id - Delete rule
  if (ruleId && method === 'DELETE') {
    const deleted = await deleteRoutingRule(env.DB, ruleId);
    if (!deleted) return jsonError(404, 'Rule not found');
    return jsonResponse({ success: true, message: 'Rule deleted' });
  }

  return jsonError(405, 'Method not allowed');
}

// ============================================
// File Upload with Auto-Failover
// ============================================

async function handleUpload(
  request: Request, 
  env: Env, 
  url: URL,
  ctx: any
): Promise<Response> {
  const requestInfo = extractRequestInfo(request);
  
  // Check Content-Length header first
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  if (contentLength > MAX_FILE_SIZE) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: { reason: 'file_too_large', contentLength, maxSize: MAX_FILE_SIZE },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(413, `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024}MB`);
  }
  
  const formData = await request.formData();
  const file = formData.get('file');
  
  if (!file || typeof file === 'string') {
    return jsonError(400, 'No file provided');
  }

  const fileObj = file as File;
  
  // Check file size
  if (fileObj.size > MAX_FILE_SIZE) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: { reason: 'file_too_large', size: fileObj.size, maxSize: MAX_FILE_SIZE },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(413, `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024}MB`);
  }
  
  // Sanitize filename and folder
  let filename: string;
  let folder: string | undefined;
  
  try {
    const filenameValidation = validateStringInput(
      formData.get('filename')?.toString() || fileObj.name, 
      'filename', 
      255
    );
    filename = filenameValidation.sanitized ? sanitizeFilename(filenameValidation.sanitized) : sanitizeFilename(fileObj.name);
    
    const rawFolder = formData.get('folder')?.toString();
    folder = rawFolder ? sanitizePath(rawFolder) : undefined;
  } catch (error) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: { reason: 'invalid_path', error: error instanceof Error ? error.message : 'Unknown' },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(400, error instanceof Error ? error.message : 'Invalid filename or folder');
  }
  
  const accountId = formData.get('accountId')?.toString();
  const vendorId = formData.get('vendorId')?.toString() || 'default';
  const backupToR2 = formData.get('backupToR2') !== 'false'; // Default: true for images
  
  const data = await fileObj.arrayBuffer();
  const fileSize = data.byteLength;
  const contentType = fileObj.type || getMimeType(filename);
  const fileType = detectFileType(contentType);
  
  // Validate file content for images (optional, non-blocking)
  if (fileType === 'image') {
    const contentValidation = validateFileContent(data, contentType);
    if (!contentValidation.valid) {
      await logAuditEvent(env.DB, {
        action: 'validation_error',
        resourceType: 'file',
        details: { 
          reason: 'content_mismatch', 
          claimedType: contentType, 
          detectedType: contentValidation.detectedType,
          warning: contentValidation.warning 
        },
        ipAddress: requestInfo.ipAddress,
        userAgent: requestInfo.userAgent,
      });
      // For now, just log - could block in production
      console.warn('File content validation warning:', contentValidation.warning);
    }
  }
  
  // Determine target provider based on file type
  const targetProvider = getDefaultProviderForFileType(fileType);
  
  // OPTIMIZATION: Parallel query for accounts and rules
  const [allAccounts, rules] = await Promise.all([
    getActiveAccounts(env.DB, vendorId),
    getEnabledRoutingRules(env.DB, vendorId)
  ]);
  
  // Track accounts we've already tried for failover
  const triedAccountIds: string[] = [];
  
  // Find an account with available storage (with failover support)
  let targetAccount: Account | null = null;
  
  if (accountId) {
    // Specific account requested
    targetAccount = allAccounts.find(a => a.id === accountId) || null;
    if (!targetAccount) {
      return jsonError(404, 'Account not found');
    }
    if (!targetAccount.isActive) {
      return jsonError(400, 'Account is not active');
    }
    // Check storage and warn if might be full
    if (!hasAvailableStorage(targetAccount, fileSize)) {
      // Auto-failover: try to find another account
      const failoverAccount = allAccounts.find(a => 
        a.provider === targetAccount!.provider && 
        a.id !== targetAccount!.id &&
        hasAvailableStorage(a, fileSize)
      );
      if (failoverAccount) {
        targetAccount = failoverAccount;
      }
    }
  } else {
    // Try routing rules first
    for (const rule of rules) {
      if (matchesCondition(fileType, fileSize, contentType, rule.condition)) {
        const ruleAccount = allAccounts.find(a => a.id === rule.action.primaryAccount);
        if (ruleAccount && ruleAccount.isActive && hasAvailableStorage(ruleAccount, fileSize)) {
          targetAccount = ruleAccount;
          break;
        } else if (ruleAccount) {
          triedAccountIds.push(ruleAccount.id);
        }
      }
    }
    
    // Fallback to default based on file type
    if (!targetAccount) {
      targetAccount = allAccounts.find(a => 
        a.provider === targetProvider && 
        !triedAccountIds.includes(a.id) &&
        hasAvailableStorage(a, fileSize)
      ) || null;
    }
  }
  
  if (!targetAccount) {
    return jsonError(400, 'No suitable storage account found with available space');
  }

  // Upload with auto-failover on storage full error
  const key = folder ? `${folder}/${filename}` : filename;
  let result: UploadResult;
  let primaryAccount = targetAccount;
  
  try {
    result = await uploadWithFailover(
      env, 
      primaryAccount, 
      key, 
      data, 
      contentType, 
      vendorId, 
      targetProvider,
      triedAccountIds,
      allAccounts
    );
  } catch (error) {
    console.error('Upload failed:', error);
    await logAuditEvent(env.DB, {
      action: 'upload',
      resourceType: 'file',
      details: { reason: 'upload_failed', error: error instanceof Error ? error.message : 'Unknown' },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(500, 'Upload failed. Please try again.');
  }
  
  // Log successful upload
  await logAuditEvent(env.DB, {
    action: 'upload',
    resourceType: 'file',
    resourceId: result.key,
    accountId: result.accountId,
    details: { filename, size: fileSize, contentType, provider: result.provider },
    ipAddress: requestInfo.ipAddress,
    userAgent: requestInfo.userAgent,
  });
  
  // Save file record
  const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  // OPTIMIZATION: Background backup using ctx.waitUntil
  let originalUrl: string | undefined;
  const backupStatus = { status: 'pending' as const, url: undefined as string | undefined };
  
  if (backupToR2 && (fileType === 'image' || fileType === 'video')) {
    // Run backup in background
    ctx.waitUntil(
      (async () => {
        try {
          const backupResult = await handleBackup(env, primaryAccount, result.key, data, contentType, vendorId, allAccounts);
          if (backupResult) {
            // Update file record with backup URL
            await env.DB.prepare(`
              UPDATE files SET 
                original_url = ?, 
                backup_account_id = ?, 
                backup_url = ?, 
                backup_status = 'completed',
                updated_at = ?
              WHERE id = ?
            `).bind(backupResult.url, backupResult.accountId, backupResult.url, Math.floor(Date.now() / 1000), fileId).run();
          }
        } catch (error) {
          console.error('Background backup failed:', error);
          await env.DB.prepare(`
            UPDATE files SET backup_status = 'failed', updated_at = ? WHERE id = ?
          `).bind(Math.floor(Date.now() / 1000), fileId).run();
        }
      })()
    );
  }
  
  await createFileRecord(env.DB, {
    id: fileId,
    key: result.key,
    accountId: result.accountId,
    provider: result.provider,
    filename,
    size: result.size,
    contentType: result.contentType,
    width: result.width,
    height: result.height,
    url: result.url,
    thumbnailUrl: result.thumbnailUrl,
    originalUrl: backupStatus.url,
    backupAccountId: undefined,
    backupUrl: undefined,
    backupStatus: backupToR2 && (fileType === 'image' || fileType === 'video') ? 'pending' : 'none',
  });
  
  return jsonResponse({
    success: true,
    file: {
      id: fileId,
      key: result.key,
      url: result.url,
      thumbnailUrl: result.thumbnailUrl,
      originalUrl: backupStatus.url, // Will be undefined initially, updated via background task
      provider: result.provider,
      accountId: result.accountId,
      size: result.size,
      contentType: result.contentType,
      width: result.width,
      height: result.height,
    },
    backup: { status: backupStatus.status },
  }, 201);
}

/**
 * Upload with automatic failover to next account on storage full
 */
async function uploadWithFailover(
  env: Env,
  initialAccount: Account,
  key: string,
  data: ArrayBuffer,
  contentType: string,
  vendorId: string,
  provider: Provider,
  triedAccountIds: string[],
  allAccounts: Account[]
): Promise<UploadResult> {
  let currentAccount = initialAccount;
  const allTriedIds = [...triedAccountIds];
  
  while (true) {
    try {
      const providerInstance = await createProviderInstance(currentAccount, env);
      const result = await providerInstance.upload(key, data, contentType);
      
      // Success - return result with actual account ID
      return {
        ...result,
        accountId: currentAccount.id,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      
      // Check if this is a storage full error
      if (error instanceof Error && isStorageFullError(error)) {
        console.log(`Storage full on account ${currentAccount.id}, trying next account...`);
        
        // Add this account to tried list
        allTriedIds.push(currentAccount.id);
        
        // Find next available account from pre-fetched list
        const nextAccount = allAccounts.find(a => 
          a.provider === provider && 
          !allTriedIds.includes(a.id) &&
          hasAvailableStorage(a, data.byteLength)
        );
        
        if (nextAccount) {
          currentAccount = nextAccount;
          continue; // Try with next account
        }
        
        // No more accounts available
        throw new Error(`Storage full on all accounts. Tried: ${allTriedIds.join(', ')}`);
      }
      
      // Not a storage full error, re-throw
      throw error;
    }
  }
}

// ============================================
// Batch Upload with Queue
// ============================================

const DEFAULT_BATCH_CONCURRENCY = 3;
const MAX_BATCH_SIZE = 50; // Max files per batch
const MAX_IMMEDIATE_PROCESSING = 10; // Process immediately if <= this many files

interface QueuedFile {
  id: string;
  filename: string;
  size: number;
  contentType: string;
  data: ArrayBuffer;
  folder?: string;
}

interface BatchUploadResult {
  batchId: string;
  status: 'processing' | 'completed' | 'partial' | 'failed';
  total: number;
  completed: number;
  failed: number;
  files: Array<{
    filename: string;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    url?: string;
    thumbnailUrl?: string;
    originalUrl?: string;
    error?: string;
  }>;
}

/**
 * Handle batch upload - accepts multiple files
 */
async function handleBatchUpload(
  request: Request, 
  env: Env, 
  url: URL,
  ctx: any
): Promise<Response> {
  const requestInfo = extractRequestInfo(request);
  
  // Check content length
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  if (contentLength > MAX_FILE_SIZE * 10) { // 10x max file size for batch
    return jsonError(413, 'Batch upload too large. Maximum total size is 1.5GB');
  }
  
  const formData = await request.formData();
  
  // Get all files from form data
  const files: File[] = [];
  const fileEntries = formData.getAll('files');
  
  // Handle both single 'files' field with multiple files and multiple 'file' fields
  for (const entry of fileEntries) {
    if (entry && typeof entry === 'object' && 'arrayBuffer' in entry) {
      files.push(entry as File);
    }
  }
  
  // Also check for individual file fields (file[0], file[1], etc.)
  for (const [key, value] of formData.entries()) {
    if (key.startsWith('file') && value && typeof value === 'object' && 'arrayBuffer' in value) {
      const fileValue = value as File;
      if (!files.some(f => f === fileValue)) {
        files.push(fileValue);
      }
    }
  }
  
  if (files.length === 0) {
    return jsonError(400, 'No files provided. Use "files" field or multiple "file" fields');
  }
  
  if (files.length > MAX_BATCH_SIZE) {
    return jsonError(400, `Too many files. Maximum ${MAX_BATCH_SIZE} files per batch`);
  }
  
  // Validate individual file sizes
  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      return jsonError(413, `File "${file.name}" too large. Maximum ${MAX_FILE_SIZE / 1024 / 1024}MB per file`);
    }
  }
  
  // Get upload settings
  const vendorId = formData.get('vendorId')?.toString() || 'default';
  const folder = formData.get('folder')?.toString();
  const backupToR2 = formData.get('backupToR2') !== 'false';
  const concurrency = Math.min(
    parseInt(formData.get('concurrency')?.toString() || String(DEFAULT_BATCH_CONCURRENCY)),
    5 // Max 5 concurrent uploads
  );
  
  // Log batch upload
  await logAuditEvent(env.DB, {
    action: 'upload',
    resourceType: 'file',
    details: { 
      type: 'batch', 
      fileCount: files.length, 
      totalSize: files.reduce((sum, f) => sum + f.size, 0),
      vendorId 
    },
    ipAddress: requestInfo.ipAddress,
    userAgent: requestInfo.userAgent,
  });
  
  // Pre-fetch accounts for all uploads
  const [allAccounts, rules] = await Promise.all([
    getActiveAccounts(env.DB, vendorId),
    getEnabledRoutingRules(env.DB, vendorId)
  ]);
  
  // For small batches, process immediately and return results
  if (files.length <= MAX_IMMEDIATE_PROCESSING) {
    return processBatchImmediate(env, files, {
      vendorId,
      folder,
      backupToR2,
      concurrency,
      allAccounts,
      rules,
      ctx,
      requestInfo,
    });
  }
  
  // For larger batches, create queue entries and process in background
  const batchId = `batch_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  // Create batch record
  await env.DB.prepare(`
    INSERT INTO upload_batches (id, vendor_id, total_files, concurrency, status, created_at)
    VALUES (?, ?, ?, ?, 'processing', ?)
  `).bind(batchId, vendorId, files.length, concurrency, Math.floor(Date.now() / 1000)).run();
  
  // Create queue entries
  const queueEntries: QueuedFile[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileId = `qfile_${Date.now()}_${i}_${Math.random().toString(36).substr(2, 6)}`;
    
    // Read file data
    const data = await file.arrayBuffer();
    
    queueEntries.push({
      id: fileId,
      filename: file.name,
      size: file.size,
      contentType: file.type || getMimeType(file.name),
      data,
      folder,
    });
  }
  
  // Process queue in background
  ctx.waitUntil(
    processQueueInBackground(env, batchId, queueEntries, {
      vendorId,
      folder,
      backupToR2,
      concurrency,
      allAccounts,
      rules,
    })
  );
  
  // Return immediately with batch ID
  return jsonResponse({
    success: true,
    batchId,
    status: 'processing',
    total: files.length,
    message: `Batch upload started. Use GET /upload/queue/${batchId} to check status.`,
    statusUrl: `/upload/queue/${batchId}`,
  }, 202);
}

/**
 * Process small batch immediately and return results
 */
async function processBatchImmediate(
  env: Env,
  files: File[],
  options: {
    vendorId: string;
    folder?: string;
    backupToR2: boolean;
    concurrency: number;
    allAccounts: Account[];
    rules: any[];
    ctx: any;
    requestInfo: { ipAddress: string; userAgent: string };
  }
): Promise<Response> {
  const results: BatchUploadResult['files'] = [];
  const batchId = `batch_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  // Process files in batches of `concurrency`
  for (let i = 0; i < files.length; i += options.concurrency) {
    const batch = files.slice(i, i + options.concurrency);
    
    // Process batch concurrently
    const batchResults = await Promise.allSettled(
      batch.map(async (file) => {
        try {
          const data = await file.arrayBuffer();
          const filename = sanitizeFilename(file.name);
          const folder = options.folder ? sanitizePath(options.folder) : undefined;
          const contentType = file.type || getMimeType(filename);
          const fileType = detectFileType(contentType);
          const targetProvider = getDefaultProviderForFileType(fileType);
          
          // Find target account
          let targetAccount = options.allAccounts.find(a => 
            a.provider === targetProvider && 
            hasAvailableStorage(a, data.byteLength)
          );
          
          if (!targetAccount) {
            throw new Error('No suitable storage account found');
          }
          
          // Upload
          const key = folder ? `${folder}/${filename}` : filename;
          const provider = await createProviderInstance(targetAccount, env);
          const result = await provider.upload(key, data, contentType);
          
          // Save file record
          const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
          await createFileRecord(env.DB, {
            id: fileId,
            key: result.key,
            accountId: targetAccount.id,
            provider: result.provider,
            filename,
            size: result.size,
            contentType: result.contentType,
            width: result.width,
            height: result.height,
            url: result.url,
            thumbnailUrl: result.thumbnailUrl,
            backupStatus: 'none',
          });
          
          // Queue background backup if needed
          if (options.backupToR2 && (fileType === 'image' || fileType === 'video')) {
            options.ctx.waitUntil(
              handleBackup(env, targetAccount, result.key, data, contentType, options.vendorId, options.allAccounts)
                .then(async (backup) => {
                  if (backup) {
                    await env.DB.prepare(`
                      UPDATE files SET 
                        original_url = ?, 
                        backup_account_id = ?, 
                        backup_url = ?, 
                        backup_status = 'completed',
                        updated_at = ?
                      WHERE id = ?
                    `).bind(backup.url, backup.accountId, backup.url, Math.floor(Date.now() / 1000), fileId).run();
                  }
                })
            );
          }
          
          return {
            filename: file.name,
            status: 'completed' as const,
            url: result.url,
            thumbnailUrl: result.thumbnailUrl,
          };
        } catch (error) {
          return {
            filename: file.name,
            status: 'failed' as const,
            error: error instanceof Error ? error.message : 'Unknown error',
          };
        }
      })
    );
    
    // Collect results
    for (const result of batchResults) {
      if (result.status === 'fulfilled') {
        results.push(result.value);
      } else {
        results.push({
          filename: files[results.length]?.name || 'unknown',
          status: 'failed',
          error: result.reason?.message || 'Unknown error',
        });
      }
    }
  }
  
  const completed = results.filter(r => r.status === 'completed').length;
  const failed = results.filter(r => r.status === 'failed').length;
  
  return jsonResponse({
    success: true,
    batchId,
    status: failed === 0 ? 'completed' : (completed > 0 ? 'partial' : 'failed'),
    total: files.length,
    completed,
    failed,
    files: results,
  }, 201);
}

/**
 * Process queue in background (for large batches)
 */
async function processQueueInBackground(
  env: Env,
  batchId: string,
  entries: QueuedFile[],
  options: {
    vendorId: string;
    folder?: string;
    backupToR2: boolean;
    concurrency: number;
    allAccounts: Account[];
    rules: any[];
  }
): Promise<void> {
  let completed = 0;
  let failed = 0;
  
  // Process in batches
  for (let i = 0; i < entries.length; i += options.concurrency) {
    const batch = entries.slice(i, i + options.concurrency);
    
    const results = await Promise.allSettled(
      batch.map(entry => processQueuedFile(env, entry, options))
    );
    
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.success) {
        completed++;
      } else {
        failed++;
      }
    }
    
    // Update batch progress
    await env.DB.prepare(`
      UPDATE upload_batches 
      SET completed_files = ?, failed_files = ?
      WHERE id = ?
    `).bind(completed, failed, batchId).run();
  }
  
  // Mark batch as complete
  const status = failed === 0 ? 'completed' : (completed > 0 ? 'partial' : 'failed');
  await env.DB.prepare(`
    UPDATE upload_batches 
    SET status = ?, completed_at = ?
    WHERE id = ?
  `).bind(status, Math.floor(Date.now() / 1000), batchId).run();
}

/**
 * Process a single queued file
 */
async function processQueuedFile(
  env: Env,
  entry: QueuedFile,
  options: {
    vendorId: string;
    folder?: string;
    backupToR2: boolean;
    allAccounts: Account[];
  }
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const filename = sanitizeFilename(entry.filename);
    const folder = options.folder ? sanitizePath(options.folder) : undefined;
    const contentType = entry.contentType || getMimeType(filename);
    const fileType = detectFileType(contentType);
    const targetProvider = getDefaultProviderForFileType(fileType);
    
    // Find target account
    let targetAccount = options.allAccounts.find(a => 
      a.provider === targetProvider && 
      hasAvailableStorage(a, entry.size)
    );
    
    if (!targetAccount) {
      throw new Error('No suitable storage account found');
    }
    
    // Upload
    const key = folder ? `${folder}/${filename}` : filename;
    const provider = await createProviderInstance(targetAccount, env);
    const result = await provider.upload(key, entry.data, contentType);
    
    // Save file record
    const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await createFileRecord(env.DB, {
      id: fileId,
      key: result.key,
      accountId: targetAccount.id,
      provider: result.provider,
      filename,
      size: result.size,
      contentType: result.contentType,
      width: result.width,
      height: result.height,
      url: result.url,
      thumbnailUrl: result.thumbnailUrl,
      backupStatus: 'none',
    });
    
    // Backup if needed
    if (options.backupToR2 && (fileType === 'image' || fileType === 'video')) {
      try {
        const backup = await handleBackup(env, targetAccount, result.key, entry.data, contentType, options.vendorId, options.allAccounts);
        if (backup) {
          await env.DB.prepare(`
            UPDATE files SET 
              original_url = ?, 
              backup_account_id = ?, 
              backup_url = ?, 
              backup_status = 'completed',
              updated_at = ?
            WHERE id = ?
          `).bind(backup.url, backup.accountId, backup.url, Math.floor(Date.now() / 1000), fileId).run();
        }
      } catch (backupError) {
        console.error('Backup failed for', filename, backupError);
      }
    }
    
    return { success: true, url: result.url };
  } catch (error) {
    return { 
      success: false, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

/**
 * Get batch upload status
 */
async function handleQueueStatus(env: Env, path: string): Promise<Response> {
  const batchId = path.replace('/upload/queue/', '');
  
  // Get batch info
  const batch = await env.DB.prepare(`
    SELECT * FROM upload_batches WHERE id = ?
  `).bind(batchId).first();
  
  if (!batch) {
    return jsonError(404, 'Batch not found');
  }
  
  return jsonResponse({
    success: true,
    batch: {
      id: batch.id,
      status: batch.status,
      total: batch.total_files,
      completed: batch.completed_files,
      failed: batch.failed_files,
      concurrency: batch.concurrency,
      createdAt: batch.created_at,
      completedAt: batch.completed_at,
    },
  });
}

// ============================================
// Multipart Upload (Large Files 5GB+)
// ============================================

const DEFAULT_PART_SIZE = 100 * 1024 * 1024; // 100MB per part
const MAX_PART_SIZE = 500 * 1024 * 1024; // 500MB max per part
const MIN_PART_SIZE = 5 * 1024 * 1024; // 5MB min per part
const MULTIPART_EXPIRY = 24 * 60 * 60; // 24 hours

/**
 * Initialize multipart upload
 * POST /multipart
 */
async function handleMultipartInit(request: Request, env: Env): Promise<Response> {
  const body = await request.json() as {
    filename: string;
    fileSize: number;
    contentType?: string;
    vendorId?: string;
    accountId?: string;
    folder?: string;
    partSize?: number;
  };

  // Validate
  if (!body.filename || !body.fileSize) {
    return jsonError(400, 'Missing required fields: filename, fileSize');
  }

  // Sanitize filename
  const filename = sanitizeFilename(body.filename);
  const folder = body.folder ? sanitizePath(body.folder) : undefined;
  const vendorId = body.vendorId || 'default';
  const contentType = body.contentType || getMimeType(filename);
  
  // Calculate part size
  let partSize = body.partSize || DEFAULT_PART_SIZE;
  partSize = Math.max(MIN_PART_SIZE, Math.min(MAX_PART_SIZE, partSize));
  
  // Calculate total parts
  const totalParts = Math.ceil(body.fileSize / partSize);
  
  if (totalParts > 10000) {
    return jsonError(400, 'Too many parts. Increase partSize or file is too large.');
  }

  // Get account for upload
  const accounts = await getActiveAccounts(env.DB, vendorId);
  const targetAccount = accounts.find(a => 
    (a.provider === 'r2' || a.provider === 'sufy') && 
    hasAvailableStorage(a, body.fileSize)
  );
  
  if (!targetAccount) {
    return jsonError(400, 'No suitable storage account found for large file upload');
  }

  // Create key
  const key = folder ? `${folder}/${filename}` : filename;

  // Initialize multipart upload with provider
  const provider = await createProviderInstance(targetAccount, env) as R2Provider | SufyProvider;
  
  try {
    const multipart = await provider.createMultipartUpload(key, contentType);
    
    // Create database record
    const id = `mp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const expiresAt = Math.floor(Date.now() / 1000) + MULTIPART_EXPIRY;
    
    await env.DB.prepare(`
      INSERT INTO multipart_uploads (
        id, upload_id, filename, content_type, total_size, 
        vendor_id, account_id, provider, folder, 
        part_size, total_parts, status, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).bind(
      id, multipart.uploadId, filename, contentType, body.fileSize,
      vendorId, targetAccount.id, targetAccount.provider, folder,
      partSize, totalParts, expiresAt
    ).run();
    
    return jsonResponse({
      success: true,
      multipart: {
        id,
        uploadId: multipart.uploadId,
        key,
        filename,
        fileSize: body.fileSize,
        partSize,
        totalParts,
        accountId: targetAccount.id,
        expiresAt,
        message: 'Multipart upload initialized. Upload parts using PUT /multipart/:id/:partNumber',
      },
    }, 201);
  } catch (error) {
    console.error('Failed to init multipart:', error);
    return jsonError(500, `Failed to initialize multipart upload: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Get multipart upload status
 * GET /multipart/:id
 */
async function handleMultipartStatus(env: Env, path: string): Promise<Response> {
  const id = path.replace('/multipart/', '');
  
  const upload = await env.DB.prepare(`
    SELECT * FROM multipart_uploads WHERE id = ?
  `).bind(id).first();
  
  if (!upload) {
    return jsonError(404, 'Multipart upload not found');
  }
  
  // Get uploaded parts
  const parts = await env.DB.prepare(`
    SELECT part_number, size, status, uploaded_at 
    FROM multipart_parts 
    WHERE upload_id = ? 
    ORDER BY part_number
  `).bind(upload.upload_id as string).all();
  
  return jsonResponse({
    success: true,
    upload: {
      id: upload.id,
      uploadId: upload.upload_id,
      filename: upload.filename,
      fileSize: upload.total_size,
      partSize: upload.part_size,
      totalParts: upload.total_parts,
      uploadedParts: upload.uploaded_parts,
      status: upload.status,
      expiresAt: upload.expires_at,
      parts: parts.results,
    },
  });
}

/**
 * Upload a part
 * PUT /multipart/:id/:partNumber
 */
async function handleMultipartUploadPart(request: Request, env: Env, path: string): Promise<Response> {
  const parts = path.replace('/multipart/', '').split('/');
  const id = parts[0];
  const partNumber = parseInt(parts[1]);
  
  if (isNaN(partNumber) || partNumber < 1 || partNumber > 10000) {
    return jsonError(400, 'Invalid part number');
  }
  
  // Get upload info
  const upload = await env.DB.prepare(`
    SELECT * FROM multipart_uploads WHERE id = ? AND status = 'pending'
  `).bind(id).first();
  
  if (!upload) {
    return jsonError(404, 'Multipart upload not found or already completed');
  }
  
  // Check expiry
  if (upload.expires_at && (upload.expires_at as number) < Math.floor(Date.now() / 1000)) {
    return jsonError(410, 'Multipart upload has expired');
  }
  
  // Get part data
  const data = await request.arrayBuffer();
  const partSize = data.byteLength;
  const expectedPartSize = upload.part_size as number;
  
  // Validate part size (last part can be smaller)
  const isLastPart = partNumber === upload.total_parts;
  if (!isLastPart && partSize < expectedPartSize) {
    return jsonError(400, `Part too small. Expected ${expectedPartSize} bytes, got ${partSize}`);
  }
  if (partSize > MAX_PART_SIZE) {
    return jsonError(413, `Part too large. Max ${MAX_PART_SIZE / 1024 / 1024}MB per part`);
  }
  
  // Get account and provider
  const account = await getAccount(env.DB, upload.account_id as string);
  if (!account) {
    return jsonError(404, 'Account not found');
  }
  
  const provider = await createProviderInstance(account, env) as R2Provider | SufyProvider;
  
  try {
    // Upload part to provider
    const result = await provider.uploadPart(
      upload.key as string,
      upload.upload_id as string,
      partNumber,
      data
    );
    
    // Save part record
    const partId = `part_${id}_${partNumber}`;
    await env.DB.prepare(`
      INSERT OR REPLACE INTO multipart_parts (
        id, upload_id, part_number, size, etag, status, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, 'uploaded', ?)
    `).bind(
      partId, upload.upload_id, partNumber, partSize, result.etag, Math.floor(Date.now() / 1000)
    ).run();
    
    // Update uploaded parts count
    await env.DB.prepare(`
      UPDATE multipart_uploads 
      SET uploaded_parts = (
        SELECT COUNT(*) FROM multipart_parts WHERE upload_id = ? AND status = 'uploaded'
      ), updated_at = ?
      WHERE id = ?
    `).bind(upload.upload_id, Math.floor(Date.now() / 1000), id).run();
    
    return jsonResponse({
      success: true,
      part: {
        partNumber,
        size: partSize,
        etag: result.etag,
      },
    });
  } catch (error) {
    console.error('Failed to upload part:', error);
    return jsonError(500, `Failed to upload part: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Complete multipart upload
 * POST /multipart/:id/complete
 */
async function handleMultipartComplete(request: Request, env: Env, path: string): Promise<Response> {
  const id = path.replace('/multipart/', '').replace('/complete', '');
  
  // Get upload info
  const upload = await env.DB.prepare(`
    SELECT * FROM multipart_uploads WHERE id = ? AND status = 'pending'
  `).bind(id).first();
  
  if (!upload) {
    return jsonError(404, 'Multipart upload not found or already completed');
  }
  
  // Get all uploaded parts
  const partsResult = await env.DB.prepare(`
    SELECT part_number, etag, size FROM multipart_parts 
    WHERE upload_id = ? AND status = 'uploaded'
    ORDER BY part_number
  `).bind(upload.upload_id).all();
  
  const parts = partsResult.results as Array<{ part_number: number; etag: string; size: number }>;
  
  // Verify all parts are uploaded
  const totalParts = upload.total_parts as number;
  if (parts.length !== totalParts) {
    return jsonError(400, `Missing parts. Expected ${totalParts}, got ${parts.length}`);
  }
  
  // Get account and provider
  const account = await getAccount(env.DB, upload.account_id as string);
  if (!account) {
    return jsonError(404, 'Account not found');
  }
  
  const provider = await createProviderInstance(account, env) as R2Provider | SufyProvider;
  
  try {
    // Complete the upload
    const result = await provider.completeMultipartUpload(
      upload.key as string,
      upload.upload_id as string,
      parts
    );
    
    // Update upload record
    await env.DB.prepare(`
      UPDATE multipart_uploads 
      SET status = 'completed', result_url = ?, result_key = ?, completed_at = ?
      WHERE id = ?
    `).bind(
      provider.getUrl(result.key),
      result.key,
      Math.floor(Date.now() / 1000),
      id
    ).run();
    
    // Create file record
    const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await createFileRecord(env.DB, {
      id: fileId,
      key: result.key,
      accountId: account.id,
      provider: account.provider,
      filename: upload.filename as string,
      size: upload.total_size as number,
      contentType: upload.content_type as string,
      url: provider.getUrl(result.key),
      backupStatus: 'none',
    });
    
    return jsonResponse({
      success: true,
      file: {
        id: fileId,
        key: result.key,
        url: provider.getUrl(result.key),
        size: upload.total_size,
        filename: upload.filename,
      },
    });
  } catch (error) {
    console.error('Failed to complete multipart:', error);
    return jsonError(500, `Failed to complete upload: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Abort multipart upload
 * DELETE /multipart/:id
 */
async function handleMultipartAbort(env: Env, path: string): Promise<Response> {
  const id = path.replace('/multipart/', '');
  
  // Get upload info
  const upload = await env.DB.prepare(`
    SELECT * FROM multipart_uploads WHERE id = ?
  `).bind(id).first();
  
  if (!upload) {
    return jsonError(404, 'Multipart upload not found');
  }
  
  // Get account and provider
  const account = await getAccount(env.DB, upload.account_id as string);
  if (account) {
    const provider = await createProviderInstance(account, env) as R2Provider | SufyProvider;
    
    try {
      // Abort at provider
      await provider.abortMultipartUpload(upload.key as string, upload.upload_id as string);
    } catch (error) {
      console.error('Failed to abort at provider:', error);
    }
  }
  
  // Delete parts
  await env.DB.prepare(`
    DELETE FROM multipart_parts WHERE upload_id = ?
  `).bind(upload.upload_id).run();
  
  // Delete upload record
  await env.DB.prepare(`
    DELETE FROM multipart_uploads WHERE id = ?
  `).bind(id).run();
  
  return jsonResponse({
    success: true,
    message: 'Multipart upload aborted',
  });
}

// ============================================
// File Get/Delete
// ============================================

async function handleFile(
  request: Request, 
  env: Env, 
  path: string, 
  url: URL,
  method: string
): Promise<Response> {
  const key = path.replace('/file/', '');
  
  // GET - Download or get info
  if (method === 'GET') {
    const fileRecord = await getFileByKey(env.DB, key);
    
    if (!fileRecord) {
      return jsonError(404, 'File not found');
    }
    
    // Return info or download
    const download = url.searchParams.get('download');
    
    if (download === 'true') {
      const account = await getAccount(env.DB, fileRecord.accountId);
      if (!account) return jsonError(404, 'Account not found');
      
      const provider = await createProviderInstance(account, env);
      const data = await provider.download(key);
      
      return new Response(data, {
        headers: {
          'Content-Type': fileRecord.contentType,
          'Content-Disposition': `attachment; filename="${fileRecord.filename}"`,
        },
      });
    }
    
    return jsonResponse({ file: fileRecord });
  }
  
  // DELETE
  if (method === 'DELETE') {
    const fileRecord = await getFileByKey(env.DB, key);
    
    if (!fileRecord) {
      return jsonError(404, 'File not found');
    }
    
    const account = await getAccount(env.DB, fileRecord.accountId);
    if (account) {
      const provider = await createProviderInstance(account, env);
      await provider.delete(key);
    }
    
    await deleteFileRecord(env.DB, fileRecord.id);
    
    return jsonResponse({ success: true, message: 'File deleted' });
  }
  
  return jsonError(405, 'Method not allowed');
}

// ============================================
// Download Original from R2
// ============================================

async function handleDownloadOriginal(
  request: Request, 
  env: Env, 
  path: string, 
  url: URL
): Promise<Response> {
  const key = path.replace('/download/', '');
  const vendorId = url.searchParams.get('vendorId') || undefined;
  
  const fileRecord = await getFileByKey(env.DB, key);
  
  if (!fileRecord) {
    return jsonError(404, 'File not found');
  }
  
  // Check if we have R2 backup URL - validate redirect URL for security
  if (fileRecord.originalUrl) {
    // Validate redirect URL is safe
    if (isValidRedirectUrl(fileRecord.originalUrl, env.ALLOWED_REDIRECT_HOSTS || '')) {
      return Response.redirect(fileRecord.originalUrl, 302);
    }
    // If URL is not validated, fall through to download from provider
  }
  
  // Fallback: download from primary provider
  const account = await getAccount(env.DB, fileRecord.accountId);
  if (!account) {
    return jsonError(404, 'Account not found');
  }
  
  const provider = await createProviderInstance(account, env);
  const data = await provider.download(key);
  
  // Sanitize filename for header
  const safeFilename = sanitizeFilename(fileRecord.filename);
  
  return new Response(data, {
    headers: {
      'Content-Type': fileRecord.contentType,
      'Content-Disposition': `attachment; filename*=UTF-8''${safeFilename}`,
      'Cache-Control': 'public, max-age=31536000',
    },
  });
}

// ============================================
// Transform (Cloudinary)
// ============================================

async function handleTransform(
  request: Request, 
  env: Env, 
  path: string, 
  url: URL
): Promise<Response> {
  const key = path.replace('/transform/', '');
  
  const fileRecord = await getFileByKey(env.DB, key);
  if (!fileRecord) {
    return jsonError(404, 'File not found');
  }
  
  const account = await getAccount(env.DB, fileRecord.accountId);
  if (!account || account.provider !== 'cloudinary') {
    return jsonError(400, 'Transform only available for Cloudinary files');
  }
  
  const provider = await createProviderInstance(account, env) as CloudinaryProvider;
  
  // Parse transform options from query
  const options: TransformOptions = {
    width: url.searchParams.get('w') ? parseInt(url.searchParams.get('w')!) : undefined,
    height: url.searchParams.get('h') ? parseInt(url.searchParams.get('h')!) : undefined,
    fit: url.searchParams.get('fit') as any,
    format: url.searchParams.get('format') as any,
    quality: url.searchParams.get('quality') || undefined,
    effect: url.searchParams.get('effect') || undefined,
  };
  
  // Special transforms
  const viesus = url.searchParams.get('viesus') === 'true';
  const faceCrop = url.searchParams.get('faceCrop') === 'true';
  const blur = url.searchParams.get('blur');
  const watermark = url.searchParams.get('watermark');
  
  let transformUrl: string;
  
  if (viesus) {
    transformUrl = provider.getViesusUrl(key);
  } else if (faceCrop) {
    const w = options.width || 300;
    const h = options.height || 300;
    transformUrl = provider.getFaceCropUrl(key, w, h);
  } else if (blur) {
    transformUrl = provider.getBlurredUrl(key, parseInt(blur) || 100);
  } else if (watermark) {
    transformUrl = provider.getWatermarkedUrl(key, watermark);
  } else {
    transformUrl = provider.getTransformedUrl(key, options);
  }
  
  // Redirect or return URL
  const redirect = url.searchParams.get('redirect') !== 'false';
  
  if (redirect) {
    return Response.redirect(transformUrl, 302);
  }
  
  return jsonResponse({
    original: fileRecord.url,
    transformed: transformUrl,
    options,
  });
}

// ============================================
// Albums
// ============================================

async function handleAlbums(
  request: Request, 
  env: Env, 
  path: string, 
  method: string
): Promise<Response> {
  // GET /albums - List albums
  if (path === '/albums' && method === 'GET') {
    const result = await env.DB.prepare('SELECT * FROM albums ORDER BY created_at DESC').all();
    return jsonResponse({ albums: result.results });
  }
  
  // POST /albums - Create album
  if (path === '/albums' && method === 'POST') {
    const body = await request.json() as { name: string; description?: string };
    const id = `album_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    await env.DB.prepare(`
      INSERT INTO albums (id, name, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(id, body.name, body.description || null, Date.now(), Date.now()).run();
    
    return jsonResponse({ id, name: body.name }, 201);
  }
  
  return jsonError(404, 'Not found');
}

// ============================================
// Stats
// ============================================

async function handleStats(env: Env, url: URL): Promise<Response> {
  const vendorId = url.searchParams.get('vendorId') || undefined;
  
  const accounts = await getAccounts(env.DB, vendorId);
  const rules = await getRoutingRules(env.DB, vendorId);
  
  const filesResult = await env.DB.prepare('SELECT COUNT(*) as count, COALESCE(SUM(size), 0) as totalSize FROM files').first();
  
  return jsonResponse({
    vendorId,
    accounts: {
      total: accounts.length,
      byProvider: {
        cloudinary: accounts.filter(a => a.provider === 'cloudinary').length,
        r2: accounts.filter(a => a.provider === 'r2').length,
        sufy: accounts.filter(a => a.provider === 'sufy').length,
      },
    },
    rules: {
      total: rules.length,
      enabled: rules.filter(r => r.enabled).length,
    },
    files: {
      total: (filesResult?.count as number) || 0,
      totalSize: (filesResult?.totalSize as number) || 0,
    },
  });
}

// ============================================
// Settings
// ============================================

async function handleSettings(
  request: Request, 
  env: Env, 
  path: string, 
  method: string
): Promise<Response> {
  if (path === '/settings' && method === 'GET') {
    const result = await env.DB.prepare('SELECT * FROM settings').all();
    const settings: Record<string, string> = {};
    for (const row of result.results as any[]) {
      settings[row.key] = row.value;
    }
    return jsonResponse({ settings });
  }
  
  return jsonError(404, 'Not found');
}

// ============================================
// Test Connection
// ============================================

async function handleTestConnection(env: Env, path: string): Promise<Response> {
  const accountId = path.replace('/test/', '');
  
  const account = await getAccount(env.DB, accountId);
  if (!account) {
    return jsonError(404, 'Account not found');
  }
  
  const provider = await createProviderInstance(account, env);
  const result = await provider.testConnection();
  
  return jsonResponse(result);
}

// ============================================
// API Keys Management (Admin Only)
// ============================================

async function handleApiKeys(
  request: Request, 
  env: Env, 
  path: string, 
  method: string
): Promise<Response> {
  const parts = path.split('/').filter(Boolean);
  const keyId = parts[1];

  // GET /api-keys - List all API keys
  if (!keyId && method === 'GET') {
    const result = await env.DB.prepare(`
      SELECT id, name, permissions, rate_limit, is_active, last_used_at, expires_at, created_at 
      FROM api_keys 
      ORDER BY created_at DESC
    `).all();
    
    return jsonResponse({ keys: result.results });
  }

  // POST /api-keys - Create new API key
  if (!keyId && method === 'POST') {
    const body = await request.json() as {
      name: string;
      permissions?: string[];
      rateLimit?: number;
      expiresIn?: number; // seconds until expiration
    };

    if (!body.name) {
      return jsonError(400, 'Missing required field: name');
    }

    // Default permissions: read only
    const permissions = body.permissions || ['read'];
    
    // Validate permissions
    const validPermissions = ['read', 'write', 'delete', 'admin'];
    for (const perm of permissions) {
      if (!validPermissions.includes(perm)) {
        return jsonError(400, `Invalid permission: ${perm}. Valid: ${validPermissions.join(', ')}`);
      }
    }

    const result = await generateApiKey(
      env.DB, 
      body.name, 
      permissions, 
      body.rateLimit || 1000,
      body.expiresIn
    );

    return jsonResponse({
      id: result.id,
      name: body.name,
      apiKey: result.apiKey,  // Only shown once!
      permissions,
      message: 'Save this API key securely. It will not be shown again.',
    }, 201);
  }

  // GET /api-keys/:id - Get single API key
  if (keyId && method === 'GET') {
    const result = await env.DB.prepare(`
      SELECT id, name, permissions, rate_limit, is_active, last_used_at, expires_at, created_at 
      FROM api_keys 
      WHERE id = ?
    `).bind(keyId).first();
    
    if (!result) {
      return jsonError(404, 'API key not found');
    }
    
    return jsonResponse({ key: result });
  }

  // DELETE /api-keys/:id - Delete API key
  if (keyId && method === 'DELETE') {
    const result = await env.DB.prepare(`
      DELETE FROM api_keys WHERE id = ?
    `).bind(keyId).run();
    
    if (!result.meta || result.meta.changes === 0) {
      return jsonError(404, 'API key not found');
    }
    
    return jsonResponse({ success: true, message: 'API key deleted' });
  }

  // PATCH /api-keys/:id - Update API key
  if (keyId && method === 'PATCH') {
    const body = await request.json() as {
      name?: string;
      permissions?: string[];
      isActive?: boolean;
      rateLimit?: number;
    };

    const updates: string[] = [];
    const values: any[] = [];

    if (body.name !== undefined) {
      updates.push('name = ?');
      values.push(body.name);
    }
    if (body.permissions !== undefined) {
      updates.push('permissions = ?');
      values.push(JSON.stringify(body.permissions));
    }
    if (body.isActive !== undefined) {
      updates.push('is_active = ?');
      values.push(body.isActive ? 1 : 0);
    }
    if (body.rateLimit !== undefined) {
      updates.push('rate_limit = ?');
      values.push(body.rateLimit);
    }

    if (updates.length === 0) {
      return jsonError(400, 'No fields to update');
    }

    values.push(keyId);
    
    const result = await env.DB.prepare(`
      UPDATE api_keys SET ${updates.join(', ')} WHERE id = ?
    `).bind(...values).run();
    
    if (!result.meta || result.meta.changes === 0) {
      return jsonError(404, 'API key not found');
    }

    // Return updated key
    const updated = await env.DB.prepare(`
      SELECT id, name, permissions, rate_limit, is_active, last_used_at, expires_at, created_at 
      FROM api_keys WHERE id = ?
    `).bind(keyId).first();
    
    return jsonResponse({ key: updated });
  }

  return jsonError(405, 'Method not allowed');
}

// ============================================
// Helper Functions
// ============================================

async function createProviderInstance(account: Account, env?: Env): Promise<CloudinaryProvider | R2Provider | SufyProvider> {
  let creds = account.credentials;
  
  // Decrypt credentials if encrypted
  if (env?.ENCRYPTION_KEY && typeof creds === 'string') {
    try {
      creds = await decryptCredentials(creds, env.ENCRYPTION_KEY);
    } catch (error) {
      console.error('Failed to decrypt credentials:', error);
      // Might not be encrypted, try using as is
    }
  }
  
  switch (account.provider) {
    case 'cloudinary':
      return new CloudinaryProvider(creds as any);
    case 'r2':
      return new R2Provider(creds as any);
    case 'sufy':
      return new SufyProvider(creds as any);
    default:
      throw new Error(`Unknown provider: ${account.provider}`);
  }
}

function matchesCondition(
  fileType: FileType, 
  size: number, 
  mimeType: string,
  condition: RoutingCondition
): boolean {
  if (condition.fileType && condition.fileType !== 'all' && condition.fileType !== fileType) {
    return false;
  }
  
  if (condition.minSize && size < condition.minSize) {
    return false;
  }
  
  if (condition.maxSize && size > condition.maxSize) {
    return false;
  }
  
  if (condition.mimeType && !mimeType.includes(condition.mimeType)) {
    return false;
  }
  
  return true;
}

function getDefaultProviderForFileType(fileType: FileType): Provider {
  switch (fileType) {
    case 'image':
    case 'video':
      return 'cloudinary';
    case 'document':
      return 'r2';
    case 'archive':
    case 'raw':
      return 'sufy';
    default:
      return 'r2';
  }
}

async function handleBackup(
  env: Env, 
  sourceAccount: Account, 
  key: string, 
  data: ArrayBuffer,
  contentType: string,
  vendorId: string,
  allAccounts?: Account[]
): Promise<{ provider: string; accountId: string; url: string } | null> {
  try {
    const fileSize = data.byteLength;
    const triedAccountIds: string[] = [];
    
    // Get R2 accounts from pre-fetched list or fetch new
    let r2Accounts: Account[] = allAccounts?.filter(a => a.provider === 'r2') || [];
    if (r2Accounts.length === 0) {
      const accounts = await getActiveAccounts(env.DB, vendorId);
      r2Accounts = accounts.filter(a => a.provider === 'r2');
    }
    
    // Find backup account with available storage
    let backupAccount: Account | undefined = r2Accounts.find(a => 
      a.id !== sourceAccount.id && 
      hasAvailableStorage(a, fileSize)
    );
    
    if (!backupAccount) {
      console.log('No R2 backup account found with available storage');
      return null;
    }
    
    // Try backup with failover
    while (true) {
      try {
        if (backupAccount && backupAccount.id === sourceAccount.id) {
          // Skip if same as source
          triedAccountIds.push(backupAccount.id);
          backupAccount = r2Accounts.find(a => 
            !triedAccountIds.includes(a.id) && 
            hasAvailableStorage(a, fileSize)
          );
          if (!backupAccount) return null;
          continue;
        }
        
        if (!backupAccount) {
          return null;
        }
        
        const provider = await createProviderInstance(backupAccount, env);
        const result = await provider.upload(key, data, contentType);
        
        return {
          provider: backupAccount.provider,
          accountId: backupAccount.id,
          url: result.url,
        };
      } catch (error) {
        if (error instanceof Error && isStorageFullError(error)) {
          if (backupAccount) {
            console.log(`R2 backup storage full on account ${backupAccount.id}, trying next...`);
            triedAccountIds.push(backupAccount.id);
          }
          
          backupAccount = r2Accounts.find(a => 
            !triedAccountIds.includes(a.id) && 
            a.id !== sourceAccount.id &&
            hasAvailableStorage(a, fileSize)
          );
          
          if (!backupAccount) {
            console.log('No more R2 accounts available for backup');
            return null;
          }
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    console.error('Backup to R2 failed:', error);
    return null;
  }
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

function jsonError(status: number, message: string, extraHeaders?: Record<string, string>): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return new Response(JSON.stringify({ success: false, error: message }), {
    status,
    headers,
  });
}
