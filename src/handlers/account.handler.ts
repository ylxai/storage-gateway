/**
 * Account Handler
 * CRUD operations for storage accounts
 */

import { getAccounts, getAccount, createAccount, updateAccount, deleteAccount } from '../db';
import {
  encryptCredentials,
  decryptCredentials,
  validateCredentials,
  isValidProvider,
  maskAccountCredentials,
} from '../security';
import { jsonResponse, jsonError } from '../utils/response';

import type { Env, Provider, Credentials, Account } from '../types';

/**
 * Handle account CRUD operations
 */
export async function handleAccounts(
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
        credentialsToStore = await encryptCredentials(
          body.credentials,
          env.ENCRYPTION_KEY
        ) as unknown as Credentials;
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
