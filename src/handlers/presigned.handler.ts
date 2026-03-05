/**
 * Presigned URL Handler
 */

import { Env } from '../types';
import { jsonResponse, jsonError } from '../utils/response';
import { getAccount, getAvailableAccount, createFileRecord } from '../db';
import {
  generateCloudinaryPresignedUrl,
  generateR2PresignedUrl,
  generateSufyPresignedUrl,
  PresignedUrlRequest,
} from '../services/presigned.service';
import { getDefaultProviderForFileType } from '../services/storage.service';

/**
 * POST /upload/presigned - Generate presigned URL
 */
export async function handlePresignedUrl(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as PresignedUrlRequest;

    // Validate input
    if (!body.filename || !body.contentType || !body.size) {
      return jsonError(400, 'Missing required fields: filename, contentType, size');
    }

    const presignedData = await generatePresignedUrlForFile(body, env);
    
    return jsonResponse({
      success: true,
      presigned: presignedData,
      instructions: {
        method: 'PUT',
        headers: {
          'Content-Type': body.contentType,
        },
        note: 'After upload completes, call POST /upload/confirm with fileId',
      },
    });
  } catch (error: any) {
    console.error('Presigned URL generation failed:', error);
    return jsonError(500, error.message || 'Failed to generate presigned URL');
  }
}

/**
 * POST /upload/presigned/batch - Generate multiple presigned URLs
 */
export async function handleBatchPresignedUrl(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as { files: PresignedUrlRequest[] };

    if (!body.files || !Array.isArray(body.files) || body.files.length === 0) {
      return jsonError(400, 'Missing or invalid files array');
    }

    if (body.files.length > 100) {
      return jsonError(400, 'Maximum 100 files per batch');
    }

    // Validate all files
    for (const file of body.files) {
      if (!file.filename || !file.contentType || !file.size) {
        return jsonError(400, `Invalid file: ${file.filename || 'unknown'}`);
      }
    }

    // Generate presigned URLs for all files
    const presignedUrls = await Promise.all(
      body.files.map(file => generatePresignedUrlForFile(file, env))
    );

    return jsonResponse({
      success: true,
      total: presignedUrls.length,
      presigned: presignedUrls,
      instructions: {
        method: 'Upload each file to its uploadUrl',
        note: 'After all uploads complete, call POST /upload/confirm/batch',
      },
    });
  } catch (error: any) {
    console.error('Batch presigned URL generation failed:', error);
    return jsonError(500, error.message || 'Failed to generate presigned URLs');
  }
}

/**
 * POST /upload/confirm/batch - Confirm multiple uploads
 */
export async function handleBatchConfirmUpload(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as {
      uploads: Array<{
        fileId: string;
        url?: string;
        publicId?: string;
      }>;
    };

    if (!body.uploads || !Array.isArray(body.uploads)) {
      return jsonError(400, 'Missing uploads array');
    }

    // Update all file records
    const results = await Promise.all(
      body.uploads.map(async (upload) => {
        try {
          const updateQuery = upload.url
            ? `UPDATE files SET url = ?, updated_at = ? WHERE id = ?`
            : `UPDATE files SET updated_at = ? WHERE id = ?`;
          
          const params = upload.url
            ? [upload.url, Math.floor(Date.now() / 1000), upload.fileId]
            : [Math.floor(Date.now() / 1000), upload.fileId];

          await env.DB.prepare(updateQuery).bind(...params).run();
          
          return { fileId: upload.fileId, success: true };
        } catch (error: any) {
          return { fileId: upload.fileId, success: false, error: error.message };
        }
      })
    );

    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    return jsonResponse({
      success: failed === 0,
      total: results.length,
      successful,
      failed,
      results,
    });
  } catch (error: any) {
    console.error('Batch confirm upload failed:', error);
    return jsonError(500, error.message || 'Failed to confirm uploads');
  }
}

/**
 * Helper: Generate presigned URL for single file
 */
async function generatePresignedUrlForFile(
  file: PresignedUrlRequest,
  env: Env
): Promise<any> {
  // Determine provider
  const fileType = getFileTypeFromMime(file.contentType);
  const provider = file.provider || getDefaultProviderForFileType(fileType);

  // Get available account
  const account = await getAvailableAccount(
    env.DB,
    file.vendorId || 'default',
    provider,
    file.size
  );

  if (!account) {
    throw new Error(`No available ${provider} account with sufficient storage`);
  }

  // Generate presigned URL based on provider
  let presignedData;
  
  switch (provider) {
    case 'cloudinary':
      presignedData = await generateCloudinaryPresignedUrl(account, file);
      break;
    case 'r2':
      presignedData = await generateR2PresignedUrl(account, file, env);
      break;
    case 'sufy':
      presignedData = await generateSufyPresignedUrl(account, file);
      break;
    default:
      throw new Error(`Unsupported provider: ${provider}`);
  }

  // Create pending file record
  await createFileRecord(env.DB, {
    id: presignedData.fileId,
    key: presignedData.key,
    filename: file.filename,
    url: '', // Will be updated on confirm
    provider: presignedData.provider,
    accountId: presignedData.accountId,
    size: file.size,
    contentType: file.contentType,
  });

  return presignedData;
}

/**
 * POST /upload/confirm - Confirm presigned upload
 */
export async function handleConfirmUpload(request: Request, env: Env): Promise<Response> {
  try {
    const body = await request.json() as {
      fileId: string;
      url?: string;
      publicId?: string;
    };

    if (!body.fileId) {
      return jsonError(400, 'Missing fileId');
    }

    // Update file record with actual URL
    const updateQuery = body.url
      ? `UPDATE files SET url = ?, updated_at = ? WHERE id = ?`
      : `UPDATE files SET updated_at = ? WHERE id = ?`;
    
    const params = body.url
      ? [body.url, Math.floor(Date.now() / 1000), body.fileId]
      : [Math.floor(Date.now() / 1000), body.fileId];

    await env.DB.prepare(updateQuery).bind(...params).run();

    return jsonResponse({
      success: true,
      message: 'Upload confirmed',
      fileId: body.fileId,
    });
  } catch (error: any) {
    console.error('Confirm upload failed:', error);
    return jsonError(500, error.message || 'Failed to confirm upload');
  }
}

function getFileTypeFromMime(mimeType: string): 'image' | 'video' | 'document' | 'archive' | 'all' {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.includes('pdf') || mimeType.includes('document')) return 'document';
  if (mimeType.includes('zip') || mimeType.includes('tar')) return 'archive';
  return 'all';
}
