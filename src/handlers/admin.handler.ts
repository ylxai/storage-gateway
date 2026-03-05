/**
 * Stats & Settings Handler
 * System statistics and settings management
 */

import { getAccounts, getRoutingRules } from '../db';
import { jsonResponse, jsonError } from '../utils/response';

import type { Env } from '../types';

/**
 * Handle stats endpoint
 */
export async function handleStats(env: Env, url: URL): Promise<Response> {
  const vendorId = url.searchParams.get('vendorId') || undefined;

  const accounts = await getAccounts(env.DB, vendorId);
  const rules = await getRoutingRules(env.DB, vendorId);

  const filesResult = await env.DB.prepare(
    'SELECT COUNT(*) as count, COALESCE(SUM(size), 0) as totalSize FROM files'
  ).first();

  return jsonResponse({
    vendorId,
    accounts: {
      total: accounts.length,
      byProvider: {
        cloudinary: accounts.filter((a) => a.provider === 'cloudinary').length,
        r2: accounts.filter((a) => a.provider === 'r2').length,
        sufy: accounts.filter((a) => a.provider === 'sufy').length,
      },
    },
    rules: {
      total: rules.length,
      enabled: rules.filter((r) => r.enabled).length,
    },
    files: {
      total: (filesResult?.count as number) || 0,
      totalSize: (filesResult?.totalSize as number) || 0,
    },
  });
}

/**
 * Handle settings endpoint
 */
export async function handleSettings(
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

/**
 * Handle test connection endpoint
 */
export async function handleTestConnection(
  env: Env,
  path: string
): Promise<Response> {
  // Dynamic import to avoid circular dependency
  const { createProviderInstance } = await import('../services/storage.service');
  const { getAccount } = await import('../db');

  const accountId = path.replace('/test/', '');

  const account = await getAccount(env.DB, accountId);
  if (!account) {
    return jsonError(404, 'Account not found');
  }

  const provider = await createProviderInstance(account, env);
  const result = await provider.testConnection();

  return jsonResponse(result);
}
