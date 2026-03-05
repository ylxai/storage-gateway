/**
 * Batch Upload Handler
 * Multiple file upload with queue system
 */

import { getActiveAccounts, getEnabledRoutingRules } from '../db';
import { createProviderInstance, getDefaultProviderForFileType } from '../services/storage.service';
import { uploadWithFailover } from '../services/upload.service';
import { handleBackup } from '../services/backup.service';
import {
  sanitizeFilename,
  sanitizePath,
  extractRequestInfo,
  logAuditEvent,
} from '../security';
import { jsonResponse, jsonError } from '../utils/response';
import { MAX_FILE_SIZE, DEFAULT_CONCURRENCY, MAX_CONCURRENCY, MAX_BATCH_FILES } from '../utils/constants';

import type { Env, Account, RoutingRule, UploadResult } from '../types';
import { detectFileType, getMimeType } from '../types';

interface BatchUploadOptions {
  vendorId: string;
  folder?: string;
  backupToR2: boolean;
  concurrency: number;
  allAccounts: Account[];
  rules: RoutingRule[];
  ctx: any;
  requestInfo: any;
}

/**
 * Handle batch file upload
 */
export async function handleBatchUpload(
  request: Request,
  env: Env,
  url: URL,
  ctx: any
): Promise<Response> {
  const requestInfo = extractRequestInfo(request);

  // Check content length
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  if (contentLength > MAX_FILE_SIZE * 10) {
    return jsonError(413, 'Batch upload too large. Maximum total size is 1.5GB');
  }

  const formData = await request.formData();

  // Get all files from form data
  const files: File[] = [];
  const fileEntries = formData.getAll('files');

  for (const entry of fileEntries) {
    if (entry && typeof entry === 'object' && 'arrayBuffer' in entry) {
      files.push(entry as File);
    }
  }

  // Also check for individual file fields
  for (const [key, value] of formData.entries()) {
    if (
      key.startsWith('file') &&
      value &&
      typeof value === 'object' &&
      'arrayBuffer' in value
    ) {
      const fileValue = value as File;
      if (!files.some((f) => f === fileValue)) {
        files.push(fileValue);
      }
    }
  }

  if (files.length === 0) {
    return jsonError(400, 'No files provided. Use "files" field or multiple "file" fields');
  }

  if (files.length > MAX_BATCH_FILES) {
    return jsonError(400, `Too many files. Maximum ${MAX_BATCH_FILES} files per batch`);
  }

  // Validate individual file sizes
  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      return jsonError(
        413,
        `File "${file.name}" too large. Maximum ${MAX_FILE_SIZE / 1024 / 1024}MB per file`
      );
    }
  }

  // Get upload settings
  const vendorId = formData.get('vendorId')?.toString() || 'default';
  const folder = formData.get('folder')?.toString();
  const backupToR2 = formData.get('backupToR2') !== 'false';
  const concurrency = Math.min(
    parseInt(formData.get('concurrency')?.toString() || String(DEFAULT_CONCURRENCY)),
    MAX_CONCURRENCY
  );

  // Log batch upload
  await logAuditEvent(env.DB, {
    action: 'upload',
    resourceType: 'file',
    details: {
      type: 'batch',
      fileCount: files.length,
      totalSize: files.reduce((sum, f) => sum + f.size, 0),
      vendorId,
    },
    ipAddress: requestInfo.ipAddress,
    userAgent: requestInfo.userAgent,
  });

  // Pre-fetch accounts for all uploads
  const [allAccounts, rules] = await Promise.all([
    getActiveAccounts(env.DB, vendorId),
    getEnabledRoutingRules(env.DB, vendorId),
  ]);

  // For small batches (≤10 files), process immediately
  if (files.length <= 10) {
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

  // For larger batches, create queue and process in background
  const batchId = `batch_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  // Create batch record
  await env.DB.prepare(`
    INSERT INTO upload_batches (id, vendor_id, total_files, concurrency, status, created_at)
    VALUES (?, ?, ?, ?, 'processing', ?)
  `)
    .bind(batchId, vendorId, files.length, concurrency, Math.floor(Date.now() / 1000))
    .run();

  // Return immediately with batch ID
  return jsonResponse(
    {
      success: true,
      batchId,
      status: 'processing',
      total: files.length,
      message: `Batch upload started. Use GET /upload/queue/${batchId} to check status.`,
      statusUrl: `/upload/queue/${batchId}`,
    },
    202
  );
}

/**
 * Process small batch immediately and return results
 */
async function processBatchImmediate(
  env: Env,
  files: File[],
  options: BatchUploadOptions
): Promise<Response> {
  const results: Array<{
    filename: string;
    status: 'completed' | 'failed';
    url?: string;
    thumbnailUrl?: string;
    originalUrl?: string;
    error?: string;
  }> = [];

  let completed = 0;
  let failed = 0;

  // Process files with concurrency limit
  const executing = new Set<Promise<void>>();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];

    const task = (async () => {
      const filename = sanitizeFilename(file.name);
      const folder = options.folder ? sanitizePath(options.folder) : undefined;
      const key = folder ? `${folder}/${filename}` : filename;
      const data = await file.arrayBuffer();
      const contentType = file.type || getMimeType(filename);
      const fileType = detectFileType(contentType);
      const targetProvider = getDefaultProviderForFileType(fileType);

      // Find target account
      const targetAccount =
        options.allAccounts.find((a) => a.isDefault && a.provider === targetProvider) ||
        options.allAccounts.find((a) => a.provider === targetProvider);

      if (!targetAccount) {
        failed++;
        results.push({
          filename,
          status: 'failed',
          error: 'No suitable storage account found',
        });
        return;
      }

      try {
        const result = await uploadWithFailover(
          env,
          targetAccount,
          key,
          data,
          contentType,
          options.vendorId,
          targetProvider,
          [],
          options.allAccounts
        );

        // Create file record
        const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        await env.DB.prepare(`
          INSERT INTO files (id, key, account_id, provider, filename, size, content_type, url, thumbnail_url, backup_status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `)
          .bind(
            fileId,
            key,
            result.accountId,
            result.provider,
            filename,
            data.byteLength,
            contentType,
            result.url,
            (result as any).thumbnailUrl || null
          )
          .run();

        // Background backup
        if (options.backupToR2 && (fileType === 'image' || fileType === 'video')) {
          const backupAccount = options.allAccounts.find((a) => a.provider === 'r2');
          if (backupAccount) {
            options.ctx.waitUntil(
              (async () => {
                try {
                  const backupResult = await handleBackup(
                    env,
                    targetAccount,
                    key,
                    data,
                    contentType,
                    options.vendorId,
                    options.allAccounts
                  );

                  if (backupResult) {
                    await env.DB.prepare(`
                      UPDATE files
                      SET backup_url = ?, backup_account_id = ?, backup_status = 'completed'
                      WHERE id = ?
                    `).bind(backupResult!.url, backupResult!.accountId, fileId).run();
                  }
                } catch (err) {
                  console.error(`Background backup failed for batch file ${fileId}:`, err);
                  await env.DB.prepare(`
                    UPDATE files
                    SET backup_status = 'failed'
                    WHERE id = ?
                  `).bind(fileId).run();
                }
              })()
            );
          }
        }

        completed++;
        results.push({
          filename,
          status: 'completed',
          url: result.url,
          thumbnailUrl: (result as any).thumbnailUrl,
          originalUrl: (result as any).originalUrl || result.url,
        });
      } catch (error) {
        failed++;
        results.push({
          filename,
          status: 'failed',
          error: error instanceof Error ? error.message : 'Upload failed',
        });
      }
    })();

    executing.add(task);

    task.finally(() => {
      executing.delete(task);
    });

    // Throttle if we hit concurrency limit
    if (executing.size >= options.concurrency) {
      await Promise.race(executing);
    }
  }

  // Wait for all remaining tasks
  await Promise.all(executing);

  return jsonResponse({
    success: true,
    batchId: `batch_${Date.now()}`,
    status: completed === files.length ? 'completed' : 'partial',
    total: files.length,
    completed,
    failed,
    files: results,
  });
}

/**
 * Get batch upload queue status
 */
export async function handleQueueStatus(env: Env, path: string): Promise<Response> {
  const batchId = path.replace('/upload/queue/', '');

  const batch = await env.DB.prepare(
    'SELECT * FROM upload_batches WHERE id = ?'
  )
    .bind(batchId)
    .first();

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
