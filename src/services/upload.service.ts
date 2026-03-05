/**
 * Upload Service
 * Upload logic with failover support
 */

import { getActiveAccounts, hasAvailableStorage, isStorageFullError } from '../db';
import { createProviderInstance } from './storage.service';

import type { Env, Account, Provider, UploadResult } from '../types';

/**
 * Upload with automatic failover to next account on storage full
 */
export async function uploadWithFailover(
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
        const nextAccount = allAccounts.find(
          (a) =>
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
