/**
 * Auth Middleware
 * API key validation and permission checking
 */

import { validateApiKey, hasPermission, isPublicEndpoint } from '../security';
import { logAuditEvent, extractRequestInfo } from '../security';
import { jsonError } from '../utils/response';

import type { Env } from '../types';

/**
 * Check if request requires admin permission
 */
export function requiresAdminPermission(path: string, method: string): boolean {
  const adminPaths = ['/api-keys', '/accounts'];
  if (method === 'DELETE') return true;
  if (adminPaths.some((p) => path.startsWith(p))) return true;
  return false;
}

/**
 * Check if request requires write permission
 */
export function requiresWritePermission(path: string, method: string): boolean {
  if (['POST', 'PATCH', 'PUT'].includes(method)) return true;
  return false;
}

/**
 * Security middleware for authentication and authorization
 */
export async function authMiddleware(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  // Skip auth for public endpoints
  if (isPublicEndpoint(path, method)) {
    return null;
  }

  // Get API key from header
  const apiKey =
    request.headers.get('x-api-key') ||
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
      details: {
        path,
        method,
        reason: 'insufficient_permissions',
        required: 'admin',
      },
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
      details: {
        path,
        method,
        reason: 'insufficient_permissions',
        required: 'write',
      },
      ipAddress: extractRequestInfo(request).ipAddress,
      userAgent: extractRequestInfo(request).userAgent,
    });

    return jsonError(403, 'Write permission required');
  }

  return null; // Allow request
}
