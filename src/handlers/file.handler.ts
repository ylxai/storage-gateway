/**
 * File Handler
 * Single file upload, download, and delete operations
 */

import { getAccount, getActiveAccounts, createFileRecord, getFileByKey, deleteFileRecord } from '../db';
import { uploadWithFailover } from '../services/upload.service';
import { handleBackup } from '../services/backup.service';
import { createProviderInstance, getDefaultProviderForFileType } from '../services/storage.service';
import {
  sanitizeFilename,
  sanitizePath,
  validateStringInput,
  validateFileContent,
  extractRequestInfo,
  logAuditEvent,
  maskAccountCredentials,
} from '../security';
import { jsonResponse, jsonError } from '../utils/response';
import { MAX_FILE_SIZE } from '../utils/constants';

import type { Env, Account } from '../types';
import { detectFileType, getMimeType } from '../types';

/**
 * Handle single file upload
 */
export async function handleUpload(
  request: Request,
  env: Env,
  url: URL,
  ctx: any
): Promise<Response> {
  const requestInfo = extractRequestInfo(request);

  // Check Content-Length header first
  const contentLength = parseInt(request.headers.get('Content-Length') || '0');
  if (contentLength > MAX_FILE_SIZE) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: { reason: 'file_too_large', contentLength, maxSize: MAX_FILE_SIZE },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(413, `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024}MB`);
  }

  const formData = await request.formData();
  const file = formData.get('file');

  if (!file || typeof file === 'string') {
    return jsonError(400, 'No file provided');
  }

  const fileObj = file as File;

  // Check file size
  if (fileObj.size > MAX_FILE_SIZE) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: { reason: 'file_too_large', size: fileObj.size, maxSize: MAX_FILE_SIZE },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(413, `File too large. Maximum size is ${MAX_FILE_SIZE / 1024 / 1024}MB`);
  }

  // Sanitize filename and folder
  let filename: string;
  let folder: string | undefined;

  try {
    const filenameValidation = validateStringInput(
      formData.get('filename')?.toString() || fileObj.name,
      'filename',
      255
    );
    filename = filenameValidation.sanitized
      ? sanitizeFilename(filenameValidation.sanitized)
      : sanitizeFilename(fileObj.name);

    const rawFolder = formData.get('folder')?.toString();
    folder = rawFolder ? sanitizePath(rawFolder) : undefined;
  } catch (error) {
    await logAuditEvent(env.DB, {
      action: 'validation_error',
      resourceType: 'file',
      details: {
        reason: 'invalid_path',
        error: error instanceof Error ? error.message : 'Unknown',
      },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(
      400,
      error instanceof Error ? error.message : 'Invalid filename or folder'
    );
  }

  const accountId = formData.get('accountId')?.toString();
  const vendorId = formData.get('vendorId')?.toString() || 'default';
  const backupToR2 = formData.get('backupToR2') !== 'false'; // Default: true for images

  const data = await fileObj.arrayBuffer();
  const fileSize = data.byteLength;
  const contentType = fileObj.type || getMimeType(filename);
  const fileType = detectFileType(contentType);

  // Validate file content for images (optional, non-blocking)
  if (fileType === 'image') {
    const contentValidation = validateFileContent(data, contentType);
    if (!contentValidation.valid) {
      await logAuditEvent(env.DB, {
        action: 'validation_error',
        resourceType: 'file',
        details: {
          reason: 'content_mismatch',
          claimedType: contentType,
          detectedType: contentValidation.detectedType,
          warning: contentValidation.warning,
        },
        ipAddress: requestInfo.ipAddress,
        userAgent: requestInfo.userAgent,
      });
      // For now, just log - could block in production
      console.warn('File content validation warning:', contentValidation.warning);
    }
  }

  // Determine target provider based on file type
  const targetProvider = getDefaultProviderForFileType(fileType);

  // Get accounts for auto-routing and failover
  const allAccounts = await getActiveAccounts(env.DB, vendorId);
  let targetAccount: Account | null = null;

  if (accountId) {
    // Use specific account
    targetAccount = allAccounts.find((a) => a.id === accountId) || null;
  } else {
    // Auto-route to default account
    targetAccount =
      allAccounts.find((a) => a.isDefault && a.provider === targetProvider) ||
      allAccounts.find((a) => a.provider === targetProvider) ||
      null;
  }

  if (!targetAccount) {
    await logAuditEvent(env.DB, {
      action: 'upload_failure',
      resourceType: 'file',
      details: { reason: 'no_account_found', provider: targetProvider },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });
    return jsonError(400, 'No suitable storage account found');
  }

  // Create storage key
  const key = folder ? `${folder}/${filename}` : filename;

  try {
    // Upload with failover support
    const result = await uploadWithFailover(
      env,
      targetAccount,
      key,
      data,
      contentType,
      vendorId,
      targetProvider,
      [],
      allAccounts
    );

    // Create database record
    const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await createFileRecord(env.DB, {
      id: fileId,
      key,
      accountId: result.accountId,
      provider: result.provider,
      filename,
      size: fileSize,
      contentType,
      width: (result as any).width,
      height: (result as any).height,
      url: result.url,
      thumbnailUrl: (result as any).thumbnailUrl,
      originalUrl: (result as any).originalUrl,
      backupStatus: 'pending',
    });

    // Background backup to R2 for images/videos
    let backupResult = null;
    if (backupToR2 && (fileType === 'image' || fileType === 'video')) {
      const backupAccount = allAccounts.find((a) => a.provider === 'r2');
      if (backupAccount) {
        ctx.waitUntil(
          (async () => {
            try {
              backupResult = await handleBackup(
                env,
                targetAccount!,
                key,
                data,
                contentType,
                vendorId,
                allAccounts
              );

              if (backupResult) {
                await env.DB.prepare(`
                  UPDATE files
                  SET backup_url = ?, backup_account_id = ?, backup_status = 'completed'
                  WHERE id = ?
                `).bind(backupResult!.url, backupResult!.accountId, fileId).run();
              }
            } catch (err) {
              console.error(`Background backup failed for file ${fileId}:`, err);
              // Update status to failed so we know it didn't complete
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

    // Log successful upload
    await logAuditEvent(env.DB, {
      action: 'upload_success',
      resourceType: 'file',
      resourceId: fileId,
      accountId: result.accountId,
      details: {
        filename,
        size: fileSize,
        provider: result.provider,
        key,
        backupEnabled: backupToR2,
      },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });

    return jsonResponse({
      success: true,
      file: {
        id: fileId,
        key,
        url: result.url,
        thumbnailUrl: (result as any).thumbnailUrl,
        originalUrl: (result as any).originalUrl || result.url,
        provider: result.provider,
        accountId: result.accountId,
        size: fileSize,
        contentType,
        width: (result as any).width,
        height: (result as any).height,
      },
      backup: backupResult
        ? {
            provider: backupResult.provider,
            accountId: backupResult.accountId,
            url: backupResult.url,
          }
        : undefined,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    await logAuditEvent(env.DB, {
      action: 'upload_failure',
      resourceType: 'file',
      details: {
        reason: 'upload_failed',
        error: errorMessage,
        provider: targetProvider,
      },
      ipAddress: requestInfo.ipAddress,
      userAgent: requestInfo.userAgent,
    });

    console.error('Upload failed:', error);
    return jsonError(500, `Upload failed: ${errorMessage}`);
  }
}

/**
 * Handle file info retrieval
 */
export async function handleFile(
  env: Env,
  path: string,
  url: URL
): Promise<Response> {
  const key = decodeURIComponent(path.replace('/file/', ''));
  const vendorId = url.searchParams.get('vendorId') || 'default';
  const download = url.searchParams.get('download') === 'true';

  const file = await getFileByKey(env.DB, key, vendorId);
  if (!file) {
    return jsonError(404, 'File not found');
  }

  if (download) {
    return jsonResponse({
      success: true,
      download: {
        url: file.url,
        filename: file.filename,
        contentType: file.contentType,
      },
    });
  }

  return jsonResponse({ file });
}

/**
 * Handle file deletion
 */
export async function handleFileDelete(
  env: Env,
  path: string,
  url: URL
): Promise<Response> {
  const key = decodeURIComponent(path.replace('/file/', ''));
  const vendorId = url.searchParams.get('vendorId') || 'default';

  const deleted = await deleteFileRecord(env.DB, key, vendorId);
  if (!deleted) {
    return jsonError(404, 'File not found');
  }

  return jsonResponse({ success: true, message: 'File deleted' });
}

/**
 * Handle original file download from R2
 */
export async function handleDownloadOriginal(
  env: Env,
  path: string
): Promise<Response> {
  const key = decodeURIComponent(path.replace('/download/', ''));

  const file = await getFileByKey(env.DB, key);
  if (!file) {
    return jsonError(404, 'File not found');
  }

  // Redirect to R2 URL if available
  if (file.originalUrl || file.backupUrl) {
    const redirectUrl = file.originalUrl || file.backupUrl;
    return Response.redirect(redirectUrl, 302);
  }

  // Fallback to primary URL
  return Response.redirect(file.url, 302);
}
