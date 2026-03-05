/**
 * Rate Limit Middleware
 * Per-IP, per-endpoint rate limiting
 */

import { checkRateLimit, getRateLimitForEndpoint } from '../security';
import { logAuditEvent, extractRequestInfo } from '../security';
import { jsonError } from '../utils/response';

import type { Env } from '../types';

/**
 * Rate limit middleware
 */
export async function rateLimitMiddleware(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  // Get client identifier for rate limiting
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rateLimitKey = `${clientIp}:${path}`;

  // Get endpoint-specific rate limit
  const rateLimit = checkRateLimit(rateLimitKey, getRateLimitForEndpoint(path, method));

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

  return null; // Allow request
}
