/**
 * Multipart Upload Handler
 * Large file upload with chunked transfer
 */

import { getActiveAccounts, hasAvailableStorage } from '../db';
import { createProviderInstance } from '../services/storage.service';
import { sanitizeFilename, sanitizePath } from '../security';
import { jsonResponse, jsonError } from '../utils/response';
import {
  DEFAULT_PART_SIZE,
  MAX_PART_SIZE,
  MIN_PART_SIZE,
  MULTIPART_EXPIRY,
} from '../utils/constants';

import type { Env } from '../types';
import { getMimeType } from '../types';
import type { R2Provider, SufyProvider } from '../providers/interface';

/**
 * Initialize multipart upload
 */
export async function handleMultipartInit(request: Request, env: Env): Promise<Response> {
  const body = await request.json() as {
    filename: string;
    fileSize: number;
    contentType?: string;
    vendorId?: string;
    accountId?: string;
    folder?: string;
    partSize?: number;
  };

  // Validate
  if (!body.filename || !body.fileSize) {
    return jsonError(400, 'Missing required fields: filename, fileSize');
  }

  // Sanitize filename
  const filename = sanitizeFilename(body.filename);
  const folder = body.folder ? sanitizePath(body.folder) : undefined;
  const vendorId = body.vendorId || 'default';
  const contentType = body.contentType || getMimeType(filename);

  // Calculate part size
  let partSize = body.partSize || DEFAULT_PART_SIZE;
  partSize = Math.max(MIN_PART_SIZE, Math.min(MAX_PART_SIZE, partSize));

  // Calculate total parts
  const totalParts = Math.ceil(body.fileSize / partSize);

  if (totalParts > 10000) {
    return jsonError(400, 'Too many parts. Increase partSize or file is too large.');
  }

  // Get account for upload
  const accounts = await getActiveAccounts(env.DB, vendorId);
  const targetAccount = accounts.find(
    (a) =>
      (a.provider === 'r2' || a.provider === 'sufy') &&
      hasAvailableStorage(a, body.fileSize)
  );

  if (!targetAccount) {
    return jsonError(400, 'No suitable storage account found for large file upload');
  }

  // Create key
  const key = folder ? `${folder}/${filename}` : filename;

  // Initialize multipart upload with provider
  const provider = (await createProviderInstance(
    targetAccount,
    env
  )) as R2Provider | SufyProvider;

  try {
    const multipart = await provider.createMultipartUpload(key, contentType);

    // Create database record
    const id = `mp_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const expiresAt = Math.floor(Date.now() / 1000) + MULTIPART_EXPIRY;

    await env.DB.prepare(`
      INSERT INTO multipart_uploads (
        id, upload_id, filename, content_type, total_size, 
        vendor_id, account_id, provider, folder, 
        part_size, total_parts, status, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `)
      .bind(
        id,
        multipart.uploadId,
        filename,
        contentType,
        body.fileSize,
        vendorId,
        targetAccount.id,
        targetAccount.provider,
        folder,
        partSize,
        totalParts,
        expiresAt
      )
      .run();

    return jsonResponse(
      {
        success: true,
        multipart: {
          id,
          uploadId: multipart.uploadId,
          key,
          filename,
          fileSize: body.fileSize,
          partSize,
          totalParts,
          accountId: targetAccount.id,
          expiresAt,
          message:
            'Multipart upload initialized. Upload parts using PUT /multipart/:id/:partNumber',
        },
      },
      201
    );
  } catch (error) {
    console.error('Failed to init multipart:', error);
    return jsonError(
      500,
      `Failed to initialize multipart upload: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}

/**
 * Get multipart upload status
 */
export async function handleMultipartStatus(env: Env, path: string): Promise<Response> {
  const id = path.replace('/multipart/', '');

  const upload = await env.DB.prepare(
    'SELECT * FROM multipart_uploads WHERE id = ?'
  )
    .bind(id)
    .first();

  if (!upload) {
    return jsonError(404, 'Multipart upload not found');
  }

  // Get uploaded parts
  const parts = await env.DB.prepare(
    'SELECT COUNT(*) as count, SUM(size) as totalSize FROM multipart_parts WHERE upload_id = ? AND status = "uploaded"'
  )
    .bind(id)
    .first();

  return jsonResponse({
    success: true,
    multipart: {
      id: upload.id,
      uploadId: upload.upload_id,
      filename: upload.filename,
      totalSize: upload.total_size,
      totalParts: upload.total_parts,
      uploadedParts: parts?.count || 0,
      partSize: upload.part_size,
      status: upload.status,
      progress: {
        percentage: upload.total_parts
          ? Math.round(((parts?.count || 0) / upload.total_parts) * 100)
          : 0,
        uploadedBytes: parts?.totalSize || 0,
        remainingParts: upload.total_parts - (parts?.count || 0),
      },
      createdAt: upload.created_at,
      expiresAt: upload.expires_at,
    },
  });
}

/**
 * Upload part of multipart file
 */
export async function handleMultipartUploadPart(
  request: Request,
  env: Env,
  path: string
): Promise<Response> {
  const parts = path.replace('/multipart/', '').split('/');
  const id = parts[0];
  const partNumber = parseInt(parts[1]);

  if (!id || isNaN(partNumber)) {
    return jsonError(400, 'Invalid multipart upload ID or part number');
  }

  // Get upload info
  const upload = await env.DB.prepare(
    'SELECT * FROM multipart_uploads WHERE id = ? AND status = "pending"'
  )
    .bind(id)
    .first();

  if (!upload) {
    return jsonError(404, 'Multipart upload not found or already completed');
  }

  // Get data
  const data = await request.arrayBuffer();

  // Upload part to provider
  const provider = (await createProviderInstance(
    { id: upload.account_id, provider: upload.provider } as any,
    env
  )) as R2Provider | SufyProvider;

  try {
    const result = await provider.uploadPart(
      upload.result_key || upload.filename,
      upload.upload_id,
      partNumber,
      data
    );

    // Save part record
    const partId = `part_${Date.now()}_${partNumber}_${Math.random().toString(36).substr(2, 6)}`;
    await env.DB.prepare(`
      INSERT OR REPLACE INTO multipart_parts (
        id, upload_id, part_number, size, etag, status, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, 'uploaded', ?)
    `)
      .bind(partId, id, partNumber, data.byteLength, result.etag, Math.floor(Date.now() / 1000))
      .run();

    // Update uploaded parts count
    await env.DB.prepare(`
      UPDATE multipart_uploads 
      SET uploaded_parts = (
        SELECT COUNT(*) FROM multipart_parts WHERE upload_id = ? AND status = 'uploaded'
      ), updated_at = ?
      WHERE id = ?
    `).bind(id, Math.floor(Date.now() / 1000), id).run();

    return jsonResponse({
      success: true,
      part: {
        partNumber,
        size: data.byteLength,
        etag: result.etag,
        status: 'uploaded',
      },
      progress: {
        uploadedParts: (upload.uploaded_parts || 0) + 1,
        totalParts: upload.total_parts,
        percentage: Math.round(
          (((upload.uploaded_parts || 0) + 1) / upload.total_parts) * 100
        ),
      },
    });
  } catch (error) {
    console.error('Failed to upload part:', error);
    return jsonError(
      500,
      `Failed to upload part: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}

/**
 * Complete multipart upload
 */
export async function handleMultipartComplete(
  request: Request,
  env: Env,
  path: string
): Promise<Response> {
  const id = path.replace('/multipart/', '').replace('/complete', '');

  // Get upload info
  const upload = await env.DB.prepare(
    'SELECT * FROM multipart_uploads WHERE id = ? AND status = "pending"'
  )
    .bind(id)
    .first();

  if (!upload) {
    return jsonError(404, 'Multipart upload not found or already completed');
  }

  // Get all parts
  const partsResult = await env.DB.prepare(
    'SELECT part_number, etag, size FROM multipart_parts WHERE upload_id = ? ORDER BY part_number'
  )
    .bind(id)
    .all();

  if (!partsResult.results || partsResult.results.length !== upload.total_parts) {
    return jsonError(
      400,
      `Not all parts uploaded. Expected ${upload.total_parts}, got ${partsResult.results?.length || 0}`
    );
  }

  const parts = partsResult.results.map((p: any) => ({
    partNumber: p.part_number,
    etag: p.etag,
    size: p.size,
  }));

  // Complete with provider
  const provider = (await createProviderInstance(
    { id: upload.account_id, provider: upload.provider } as any,
    env
  )) as R2Provider | SufyProvider;

  try {
    const result = await provider.completeMultipartUpload(
      upload.result_key || upload.filename,
      upload.upload_id,
      parts
    );

    // Create file record
    const fileId = `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await env.DB.prepare(`
      INSERT INTO files (id, key, account_id, provider, filename, size, content_type, url, backup_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `)
      .bind(
        fileId,
        result.key,
        upload.account_id,
        upload.provider,
        upload.filename,
        upload.total_size,
        upload.content_type,
        result.location || result.url,
        'pending'
      )
      .run();

    // Update upload status
    await env.DB.prepare(`
      UPDATE multipart_uploads 
      SET status = 'completed', result_url = ?, result_key = ?, completed_at = ?, updated_at = ?
      WHERE id = ?
    `)
      .bind(
        result.location || result.url,
        result.key,
        Math.floor(Date.now() / 1000),
        Math.floor(Date.now() / 1000),
        id
      )
      .run();

    return jsonResponse({
      success: true,
      file: {
        id: fileId,
        key: result.key,
        url: result.location || result.url,
        size: upload.total_size,
        contentType: upload.content_type,
        provider: upload.provider,
        accountId: upload.account_id,
      },
    });
  } catch (error) {
    console.error('Failed to complete multipart:', error);
    return jsonError(
      500,
      `Failed to complete multipart upload: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}

/**
 * Abort multipart upload
 */
export async function handleMultipartAbort(env: Env, path: string): Promise<Response> {
  const id = path.replace('/multipart/', '');

  // Get upload info
  const upload = await env.DB.prepare('SELECT * FROM multipart_uploads WHERE id = ?')
    .bind(id)
    .first();

  if (!upload) {
    return jsonError(404, 'Multipart upload not found');
  }

  // Abort with provider
  const provider = (await createProviderInstance(
    { id: upload.account_id, provider: upload.provider } as any,
    env
  )) as R2Provider | SufyProvider;

  try {
    await provider.abortMultipartUpload(upload.result_key || upload.filename, upload.upload_id);

    // Delete parts
    await env.DB.prepare('DELETE FROM multipart_parts WHERE upload_id = ?')
      .bind(id)
      .run();

    // Delete upload record
    await env.DB.prepare('DELETE FROM multipart_uploads WHERE id = ?')
      .bind(id)
      .run();

    return jsonResponse({
      success: true,
      message: 'Multipart upload aborted',
    });
  } catch (error) {
    console.error('Failed to abort multipart:', error);
    return jsonError(
      500,
      `Failed to abort multipart upload: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}
