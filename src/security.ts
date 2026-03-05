/**
 * Security Module for Storage Gateway
 * Handles authentication, encryption, input validation, and rate limiting
 */

import type { Env, Account, Credentials } from './types';

// ============================================
// API Key Authentication
// ============================================

export interface ApiKeyInfo {
  id: string;
  name: string;
  permissions: string[];
  rateLimit: number;
}

/**
 * Validate API key from request
 */
export async function validateApiKey(
  db: D1Database, 
  apiKey: string
): Promise<ApiKeyInfo | null> {
  if (!apiKey) return null;
  
  // Hash the API key for comparison
  const keyHash = await sha256(apiKey);
  
  const result = await db.prepare(`
    SELECT id, name, permissions, rate_limit 
    FROM api_keys 
    WHERE key_hash = ? AND is_active = 1
      AND (expires_at IS NULL OR expires_at > ?)
  `).bind(keyHash, Math.floor(Date.now() / 1000)).first();
  
  if (!result) return null;
  
  // Update last used
  await db.prepare(`
    UPDATE api_keys SET last_used_at = ? WHERE id = ?
  `).bind(Math.floor(Date.now() / 1000), result.id).run();
  
  return {
    id: result.id as string,
    name: result.name as string,
    permissions: JSON.parse(result.permissions as string),
    rateLimit: result.rate_limit as number,
  };
}

/**
 * Generate a new API key
 */
export async function generateApiKey(
  db: D1Database,
  name: string,
  permissions: string[] = ['read'],
  rateLimit: number = 1000,
  expiresIn?: number
): Promise<{ id: string; apiKey: string }> {
  const id = `key_${Date.now()}_${randomString(9)}`;
  const apiKey = `sg_${randomString(32)}`;
  const keyHash = await sha256(apiKey);
  const expiresAt = expiresIn ? Math.floor(Date.now() / 1000) + expiresIn : null;
  
  await db.prepare(`
    INSERT INTO api_keys (id, name, key_hash, permissions, rate_limit, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    id, 
    name, 
    keyHash, 
    JSON.stringify(permissions), 
    rateLimit, 
    expiresAt
  ).run();
  
  return { id, apiKey };
}

/**
 * Check if API key has required permission
 */
export function hasPermission(keyInfo: ApiKeyInfo | null, permission: string): boolean {
  if (!keyInfo) return false;
  return keyInfo.permissions.includes('admin') || keyInfo.permissions.includes(permission);
}

// ============================================
// Public Endpoints (no auth required)
// ============================================

const PUBLIC_ENDPOINTS: { path: string; methods: string[] }[] = [
  { path: '/', methods: ['GET'] },
  { path: '/health', methods: ['GET'] },
];

/**
 * Check if endpoint is public (no auth required)
 */
export function isPublicEndpoint(path: string, method: string): boolean {
  for (const endpoint of PUBLIC_ENDPOINTS) {
    if (path === endpoint.path && endpoint.methods.includes(method)) {
      return true;
    }
  }
  return false;
}

/**
 * Check if endpoint requires write permission
 */
export function requiresWritePermission(path: string, method: string): boolean {
  const writeMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  return writeMethods.includes(method);
}

/**
 * Check if endpoint requires admin permission
 */
export function requiresAdminPermission(path: string, method: string): boolean {
  // Account and API key management require admin
  if (path.startsWith('/accounts') && method !== 'GET') return true;
  if (path.startsWith('/settings') && method !== 'GET') return true;
  if (path.startsWith('/api-keys')) return true; // All API key operations require admin
  return false;
}

// ============================================
// Credentials Encryption
// ============================================

/**
 * Encrypt credentials using AES-GCM
 */
export async function encryptCredentials(
  credentials: Credentials,
  encryptionKey: string
): Promise<string> {
  const key = await deriveEncryptionKey(encryptionKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(credentials));
  
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    data
  );
  
  // Combine IV + encrypted data
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.length);
  
  return btoa(String.fromCharCode(...combined));
}

/**
 * Decrypt credentials using AES-GCM
 */
export async function decryptCredentials(
  encryptedData: string,
  encryptionKey: string
): Promise<Credentials> {
  const key = await deriveEncryptionKey(encryptionKey);
  const combined = Uint8Array.from(atob(encryptedData), c => c.charCodeAt(0));
  
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );
  
  return JSON.parse(new TextDecoder().decode(decrypted));
}

/**
 * Derive encryption key from string
 */
async function deriveEncryptionKey(key: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(key);
  
  // Use SHA-256 to derive a 256-bit key
  const hash = await crypto.subtle.digest('SHA-256', keyData);
  
  return crypto.subtle.importKey(
    'raw',
    hash,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

// ============================================
// Input Validation & Sanitization
// ============================================

const DANGEROUS_PATTERNS = [
  /\.\./,           // Path traversal
  /<script/i,       // XSS
  /javascript:/i,   // XSS
  /on\w+=/i,        // Event handlers
  /data:/i,         // Data URLs
];

/**
 * Sanitize path/folder to prevent path traversal
 */
export function sanitizePath(path: string): string {
  if (!path) return '';
  
  // Remove path traversal attempts
  let sanitized = path
    .replace(/\.\./g, '')           // Remove ..
    .replace(/[<>:"|?*]/g, '')      // Remove invalid chars
    .replace(/\/+/g, '/')           // Remove multiple slashes
    .replace(/^\/+/, '')            // Remove leading slashes
    .trim();
  
  // Validate length
  if (sanitized.length > 255) {
    throw new Error('Path too long (max 255 characters)');
  }
  
  // Check for remaining dangerous patterns
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(sanitized)) {
      throw new Error('Invalid characters in path');
    }
  }
  
  return sanitized;
}

/**
 * Sanitize filename for Content-Disposition header
 */
export function sanitizeFilename(filename: string): string {
  if (!filename) return 'download';
  
  // RFC 5987 encoding
  const sanitized = filename
    .replace(/[<>:"\/\\|?*]/g, '_')
    .replace(/\.\./g, '')
    .trim();
  
  // Limit length
  if (sanitized.length > 200) {
    const ext = sanitized.split('.').pop() || '';
    return sanitized.substring(0, 200 - ext.length - 1) + '.' + ext;
  }
  
  return sanitized || 'download';
}

/**
 * Validate provider type
 */
export function isValidProvider(provider: string): provider is 'cloudinary' | 'r2' | 'sufy' {
  return ['cloudinary', 'r2', 'sufy'].includes(provider);
}

/**
 * Validate credentials structure for each provider
 */
export function validateCredentials(provider: string, credentials: any): { valid: boolean; error?: string } {
  if (!credentials || typeof credentials !== 'object') {
    return { valid: false, error: 'Credentials must be an object' };
  }
  
  switch (provider) {
    case 'cloudinary':
      if (!credentials.cloudName) return { valid: false, error: 'cloudName required' };
      if (!credentials.apiKey) return { valid: false, error: 'apiKey required' };
      if (!credentials.apiSecret) return { valid: false, error: 'apiSecret required' };
      break;
      
    case 'r2':
      if (!credentials.accountId) return { valid: false, error: 'accountId required' };
      if (!credentials.accessKeyId) return { valid: false, error: 'accessKeyId required' };
      if (!credentials.secretAccessKey) return { valid: false, error: 'secretAccessKey required' };
      if (!credentials.bucketName) return { valid: false, error: 'bucketName required' };
      break;
      
    case 'sufy':
      if (!credentials.accessKeyId) return { valid: false, error: 'accessKeyId required' };
      if (!credentials.secretAccessKey) return { valid: false, error: 'secretAccessKey required' };
      if (!credentials.bucketName) return { valid: false, error: 'bucketName required' };
      if (!credentials.region) return { valid: false, error: 'region required' };
      break;
      
    default:
      return { valid: false, error: `Unknown provider: ${provider}` };
  }
  
  return { valid: true };
}

// ============================================
// Rate Limiting
// ============================================

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

// Rate limit presets by endpoint type (requests per minute)
export const RATE_LIMIT_PRESETS = {
  // Lenient limits for normal operations
  read: 500,        // GET requests - high limit
  write: 100,       // POST/PATCH - moderate limit
  upload: 30,       // File uploads - lower limit (more resource intensive)
  admin: 50,        // Admin operations - moderate limit
  default: 200,     // Default fallback
};

/**
 * Get rate limit for endpoint type
 */
export function getRateLimitForEndpoint(path: string, method: string): number {
  // Upload endpoints - lowest limit
  if (path === '/upload' || path.startsWith('/upload')) {
    return RATE_LIMIT_PRESETS.upload;
  }
  
  // Admin endpoints
  if (path.startsWith('/api-keys') || (path.startsWith('/accounts') && method !== 'GET')) {
    return RATE_LIMIT_PRESETS.admin;
  }
  
  // Write operations
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return RATE_LIMIT_PRESETS.write;
  }
  
  // Read operations
  if (method === 'GET') {
    return RATE_LIMIT_PRESETS.read;
  }
  
  return RATE_LIMIT_PRESETS.default;
}

/**
 * Check rate limit for a key
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number = 60000
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(key);
  
  if (!entry || entry.resetAt < now) {
    // New window
    const newEntry: RateLimitEntry = {
      count: 1,
      resetAt: now + windowMs,
    };
    rateLimitStore.set(key, newEntry);
    return { allowed: true, remaining: limit - 1, resetAt: newEntry.resetAt };
  }
  
  if (entry.count >= limit) {
    // Limit exceeded
    return { allowed: false, remaining: 0, resetAt: entry.resetAt };
  }
  
  // Increment
  entry.count++;
  return { allowed: true, remaining: limit - entry.count, resetAt: entry.resetAt };
}

/**
 * Clean up expired rate limit entries
 */
export function cleanupRateLimits(): void {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetAt < now) {
      rateLimitStore.delete(key);
    }
  }
}

// ============================================
// CORS Headers
// ============================================

/**
 * Get CORS headers based on request origin
 */
export function getCorsHeaders(request: Request, allowedOrigins: string): HeadersInit {
  const origin = request.headers.get('Origin');
  const origins = allowedOrigins.split(',').map(o => o.trim());
  
  // In development, allow all origins
  if (origins.includes('*')) {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
      'Access-Control-Expose-Headers': 'Content-Type, X-Total-Count, X-RateLimit-Remaining',
    };
  }
  
  // Check if origin is allowed
  if (origin && origins.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Max-Age': '86400',
      'Access-Control-Expose-Headers': 'Content-Type, X-Total-Count, X-RateLimit-Remaining',
    };
  }
  
  // Default: allow first configured origin
  return {
    'Access-Control-Allow-Origin': origins[0] || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

// ============================================
// Security Headers
// ============================================

export const securityHeaders: HeadersInit = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// ============================================
// Helper Functions
// ============================================

async function sha256(message: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, x => chars[x % chars.length]).join('');
}

// ============================================
// Mask Account Credentials for API Response
// ============================================

export function maskAccountCredentials(account: Account): Omit<Account, 'credentials'> & { credentials: Record<string, any> } {
  const { credentials, ...rest } = account;
  const maskedCreds: Record<string, any> = {};
  
  for (const [key, value] of Object.entries(credentials)) {
    const keyLower = key.toLowerCase();
    
    // Show non-sensitive fields
    if (['cloudname', 'bucketname', 'publicurl', 'region', 'spaceid', 'accountid'].includes(keyLower)) {
      maskedCreds[key] = value;
    }
    // Partially mask access keys
    else if (['apikey', 'accesskeyid'].includes(keyLower) && typeof value === 'string') {
      maskedCreds[key] = '***' + value.slice(-4);
    }
    // Fully mask secrets
    else if (['apisecret', 'secretaccesskey'].includes(keyLower)) {
      maskedCreds[key] = '***';
    }
    // Unknown field - mask it
    else {
      maskedCreds[key] = '***';
    }
  }
  
  return { ...rest, credentials: maskedCreds };
}

// ============================================
// Validate Redirect URL
// ============================================

/**
 * Check if URL is safe for redirect
 */
export function isValidRedirectUrl(url: string, allowedHosts: string): boolean {
  try {
    const parsed = new URL(url);
    const hosts = allowedHosts.split(',').map(h => h.trim().toLowerCase());
    
    // Allow common storage hosts
    const defaultHosts = [
      'r2.cloudflarestorage.com',
      'cloudinary.com',
      'res.cloudinary.com',
      'sufybkt.com',
    ];
    
    const allHosts = [...defaultHosts, ...hosts];
    
    return allHosts.some(host => 
      parsed.hostname === host || parsed.hostname.endsWith('.' + host)
    );
  } catch {
    return false;
  }
}

// ============================================
// File Validation
// ============================================

// Magic numbers for file type validation
const FILE_SIGNATURES: Record<string, { signature: number[]; offset: number; mask?: number[] }> = {
  'image/jpeg': { signature: [0xFF, 0xD8, 0xFF], offset: 0 },
  'image/png': { signature: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], offset: 0 },
  'image/gif': { signature: [0x47, 0x49, 0x46, 0x38], offset: 0 },
  'image/webp': { signature: [0x52, 0x49, 0x46, 0x46], offset: 0 }, // RIFF, need to check WEBP after
  'image/bmp': { signature: [0x42, 0x4D], offset: 0 },
  'video/mp4': { signature: [0x00, 0x00, 0x00], offset: 0, mask: [0xFF, 0xFF, 0xFF] }, // ftyp comes after
  'application/pdf': { signature: [0x25, 0x50, 0x44, 0x46], offset: 0 }, // %PDF
};

/**
 * Validate file content matches claimed MIME type
 */
export function validateFileContent(
  data: ArrayBuffer, 
  claimedType: string
): { valid: boolean; detectedType?: string; warning?: string } {
  if (data.byteLength < 8) {
    return { valid: true, warning: 'File too small to validate' };
  }
  
  const bytes = new Uint8Array(data.slice(0, 16));
  
  // Check each known file type
  for (const [mimeType, config] of Object.entries(FILE_SIGNATURES)) {
    const { signature, offset } = config;
    
    let matches = true;
    for (let i = 0; i < signature.length; i++) {
      const byteIndex = offset + i;
      if (byteIndex >= bytes.length) {
        matches = false;
        break;
      }
      
      if (config.mask && config.mask[i]) {
        if ((bytes[byteIndex] & config.mask[i]) !== signature[i]) {
          matches = false;
          break;
        }
      } else {
        if (bytes[byteIndex] !== signature[i]) {
          matches = false;
          break;
        }
      }
    }
    
    if (matches) {
      // Special check for WebP (RIFF....WEBP)
      if (mimeType === 'image/webp') {
        const webpCheck = bytes[8] === 0x57 && bytes[9] === 0x45 && 
                          bytes[10] === 0x42 && bytes[11] === 0x50;
        if (!webpCheck) continue;
      }
      
      // Type detected
      if (claimedType && !claimedType.includes(mimeType.split('/')[0])) {
        // Claimed type doesn't match detected type
        return {
          valid: false,
          detectedType: mimeType,
          warning: `File claims to be ${claimedType} but appears to be ${mimeType}`,
        };
      }
      
      return { valid: true, detectedType: mimeType };
    }
  }
  
  // Unknown file type - allow but log
  return { 
    valid: true, 
    warning: 'Unknown file type - could not validate content' 
  };
}

// ============================================
// Security Audit Logging
// ============================================

export interface AuditLogEntry {
  action: 'auth_success' | 'auth_failure' | 'upload' | 'download' | 'delete' | 
          'account_create' | 'account_update' | 'account_delete' | 
          'api_key_create' | 'api_key_delete' | 'rate_limit_exceeded' | 
          'validation_error' | 'security_violation';
  resourceType: 'account' | 'file' | 'api_key' | 'auth' | 'system';
  resourceId?: string;
  accountId?: string;
  details?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Log security-relevant events
 */
export async function logAuditEvent(
  db: D1Database,
  entry: AuditLogEntry
): Promise<void> {
  try {
    const id = `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    await db.prepare(`
      INSERT INTO audit_log (id, action, resource_type, resource_id, account_id, details, ip_address, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      entry.action,
      entry.resourceType,
      entry.resourceId || null,
      entry.accountId || null,
      entry.details ? JSON.stringify(entry.details) : null,
      entry.ipAddress || null,
      entry.userAgent || null,
      Math.floor(Date.now() / 1000)
    ).run();
  } catch (error) {
    // Don't fail the request if audit logging fails
    console.error('Failed to write audit log:', error);
  }
}

/**
 * Extract request info for audit logging
 */
export function extractRequestInfo(request: Request): { ipAddress: string; userAgent: string } {
  return {
    ipAddress: request.headers.get('CF-Connecting-IP') || 
               request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 
               'unknown',
    userAgent: request.headers.get('User-Agent') || 'unknown',
  };
}

// ============================================
// Additional Input Validation
// ============================================

const MAX_STRING_LENGTH = 1000;
const MAX_DESCRIPTION_LENGTH = 5000;

/**
 * Validate string input for common attacks
 */
export function validateStringInput(
  value: string, 
  fieldName: string,
  maxLength: number = MAX_STRING_LENGTH
): { valid: boolean; error?: string; sanitized?: string } {
  if (!value || typeof value !== 'string') {
    return { valid: false, error: `${fieldName} is required` };
  }
  
  // Trim whitespace
  let sanitized = value.trim();
  
  // Check length
  if (sanitized.length > maxLength) {
    return { valid: false, error: `${fieldName} exceeds maximum length of ${maxLength}` };
  }
  
  // Check for null bytes
  if (sanitized.includes('\0')) {
    return { valid: false, error: `${fieldName} contains invalid characters` };
  }
  
  // Check for obvious XSS patterns (for logging purposes, still allow after sanitization)
  const xssPatterns = [
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    /javascript:/gi,
    /on\w+\s*=/gi,
  ];
  
  for (const pattern of xssPatterns) {
    if (pattern.test(sanitized)) {
      // Log potential XSS attempt
      console.warn(`Potential XSS in ${fieldName}:`, sanitized.substring(0, 100));
      // Remove the dangerous content
      sanitized = sanitized.replace(pattern, '');
    }
  }
  
  return { valid: true, sanitized };
}

/**
 * Validate integer input
 */
export function validateIntegerInput(
  value: any,
  fieldName: string,
  min?: number,
  max?: number
): { valid: boolean; error?: string; value?: number } {
  const num = parseInt(value);
  
  if (isNaN(num)) {
    return { valid: false, error: `${fieldName} must be a valid integer` };
  }
  
  if (min !== undefined && num < min) {
    return { valid: false, error: `${fieldName} must be at least ${min}` };
  }
  
  if (max !== undefined && num > max) {
    return { valid: false, error: `${fieldName} must be at most ${max}` };
  }
  
  return { valid: true, value: num };
}

/**
 * Validate JSON input size
 */
export function validateJsonSize(
  request: Request,
  maxSizeBytes: number = 1024 * 1024 // 1MB default
): { valid: boolean; error?: string } {
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  
  if (contentLength > maxSizeBytes) {
    return { valid: false, error: `Request body too large (max ${maxSizeBytes / 1024 / 1024}MB)` };
  }
  
  return { valid: true };
}
