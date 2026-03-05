/**
 * Backup Service
 * Background backup logic with failover support
 */

import { getActiveAccounts, hasAvailableStorage, isStorageFullError } from '../db';
import { createProviderInstance } from './storage.service';

import type { Env, Account } from '../types';

/**
 * Handle backup to R2 with automatic failover
 */
export async function handleBackup(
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
    let r2Accounts: Account[] = allAccounts?.filter((a) => a.provider === 'r2') || [];
    if (r2Accounts.length === 0) {
      const accounts = await getActiveAccounts(env.DB, vendorId);
      r2Accounts = accounts.filter((a) => a.provider === 'r2');
    }

    // Find backup account with available storage
    let backupAccount: Account | undefined = r2Accounts.find(
      (a) => a.id !== sourceAccount.id && hasAvailableStorage(a, fileSize)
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
          backupAccount = r2Accounts.find(
            (a) => !triedAccountIds.includes(a.id) && hasAvailableStorage(a, fileSize)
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

          backupAccount = r2Accounts.find(
            (a) =>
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
