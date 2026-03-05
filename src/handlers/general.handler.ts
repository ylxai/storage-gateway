/**
 * General Endpoints Handler
 * Root, Health, Transform, Albums
 */

import { jsonResponse, jsonError } from '../utils/response';
import type { Env } from '../types';

/**
 * Handle root endpoint
 */
export function handleRoot(env: Env): Response {
  return jsonResponse({
    name: 'Storage Gateway',
    version: '2.6.0-refactored',
    environment: env.ENV || 'production',
    providers: ['cloudinary', 'r2', 'sufy'],
    features: [
      'Multi-provider storage',
      'Auto-failover',
      'Batch upload',
      'Multipart upload',
      'API key authentication',
      'Rate limiting',
    ],
    documentation: '/docs',
  });
}

/**
 * Handle image transformation
 */
export async function handleTransform(
  request: Request,
  env: Env,
  path: string,
  url: URL
): Promise<Response> {
  // Delegate to Cloudinary provider transform logic
  const key = decodeURIComponent(path.replace('/transform/', ''));
  const options = {
    width: parseInt(url.searchParams.get('w') || '200'),
    height: parseInt(url.searchParams.get('h') || '200'),
    quality: url.searchParams.get('q') || 'auto',
    crop: url.searchParams.get('c') || 'fill',
  };

  // Get file from DB to find cloudinary URL
  const { getFileByKey } = await import('../db');
  const vendorId = url.searchParams.get('vendorId') || 'default';
  const file = await getFileByKey(env.DB, key, vendorId);

  if (!file || !file.thumbnailUrl) {
    return jsonError(404, 'File not found or no thumbnail available');
  }

  // Apply transformations to thumbnail URL
  const transformedUrl = applyCloudinaryTransform(file.thumbnailUrl, options);

  return jsonResponse({
    success: true,
    transformedUrl,
    originalUrl: file.url,
    thumbnailUrl: file.thumbnailUrl,
  });
}

function applyCloudinaryTransform(base_url: string, options: any): string {
  // Parse Cloudinary URL and apply transformations
  const parts = base_url.split('/upload/');
  if (parts.length < 2) return base_url;

  const transformation = [
    options.width ? `w_${options.width}` : '',
    options.height ? `h_${options.height}` : '',
    options.quality ? `q_${options.quality}` : '',
    options.crop ? `c_${options.crop}` : '',
  ]
    .filter(Boolean)
    .join(',');

  return transformation
    ? `${parts[0]}/upload/${transformation}/${parts[1]}`
    : base_url;
}

/**
 * Handle albums (placeholder)
 */
export async function handleAlbums(
  request: Request,
  env: Env,
  path: string,
  method: string,
  url: URL
): Promise<Response> {
  // Placeholder for album functionality
  return jsonResponse({ albums: [], message: 'Album feature coming soon' });
}
