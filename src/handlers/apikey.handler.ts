/**
 * API Keys Handler
 * CRUD operations for API keys
 */

import { generateApiKey } from '../security';
import { jsonResponse, jsonError } from '../utils/response';

import type { Env } from '../types';

/**
 * Handle API key CRUD operations
 */
export async function handleApiKeys(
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
        return jsonError(
          400,
          `Invalid permission: ${perm}. Valid: ${validPermissions.join(', ')}`
        );
      }
    }

    const result = await generateApiKey(
      env.DB,
      body.name,
      permissions,
      body.rateLimit || 1000,
      body.expiresIn
    );

    return jsonResponse(
      {
        id: result.id,
        name: body.name,
        apiKey: result.apiKey, // Only shown once!
        permissions,
        message: 'Save this API key securely. It will not be shown again.',
      },
      201
    );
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
