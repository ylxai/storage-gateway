/**
 * Storage Service
 * Provider instance creation and routing logic
 */

import { CloudinaryProvider } from '../providers/cloudinary';
import { R2Provider } from '../providers/r2';
import { SufyProvider } from '../providers/sufy';
import { decryptCredentials } from '../security';

import type { Env, Account, Provider, FileType, RoutingCondition, Credentials } from '../types';

/**
 * Create provider instance from account
 */
export async function createProviderInstance(
  account: Account,
  env?: Env
): Promise<CloudinaryProvider | R2Provider | SufyProvider> {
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

/**
 * Check if file matches routing condition
 */
export function matchesCondition(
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

/**
 * Get default provider for file type
 */
export function getDefaultProviderForFileType(fileType: FileType): Provider {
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
