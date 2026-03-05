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

    // Determine provider
    const fileType = getFileTypeFromMime(body.contentType);
    const provider = body.provider || getDefaultProviderForFileType(fileType);

    // Get available account
    const account = await getAvailableAccount(
      env.DB,
      body.vendorId || 'default',
      provider,
      body.size
    );

    if (!account) {
      return jsonError(503, `No available ${provider} account with sufficient storage`);
    }

    // Generate presigned URL based on provider
    let presignedData;
    
    switch (provider) {
      case 'cloudinary':
        presignedData = await generateCloudinaryPresignedUrl(account, body);
        break;
      case 'r2':
        presignedData = await generateR2PresignedUrl(account, body, env);
        break;
      case 'sufy':
        presignedData = await generateSufyPresignedUrl(account, body);
        break;
      default:
        return jsonError(400, `Unsupported provider: ${provider}`);
    }

    // Create pending file record
    await createFileRecord(env.DB, {
      id: presignedData.fileId,
      key: presignedData.key,
      url: '', // Will be updated on confirm
      provider: presignedData.provider,
      accountId: presignedData.accountId,
      size: body.size,
      contentType: body.contentType,
      uploadedAt: Date.now(),
    });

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
