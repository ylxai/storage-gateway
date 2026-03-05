/**
 * S3-Compatible API Types
 * Types for S3 operations and responses
 */

export interface S3Config {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  buckets: S3BucketConfig[];
}

export interface S3BucketConfig {
  name: string;
  provider: 'r2' | 'sufy' | 'cloudinary';
  prefix?: string;
  default?: boolean;
}

export interface S3Object {
  key: string;
  lastModified: Date;
  etag: string;
  size: number;
  storageClass: string;
}

export interface S3Bucket {
  name: string;
  creationDate: Date;
}

export interface ListBucketsResult {
  buckets: S3Bucket[];
  owner: {
    id: string;
    displayName: string;
  };
}

export interface ListObjectsResult {
  name: string;
  prefix: string;
  delimiter?: string;
  maxKeys: number;
  isTruncated: boolean;
  contents: S3Object[];
  commonPrefixes?: string[];
  encodingType?: string;
}

export interface ListObjectsV2Result extends ListObjectsResult {
  keyCount: number;
  continuationToken?: string;
  nextContinuationToken?: string;
  startAfter?: string;
}

export interface GetObjectResult {
  body: ArrayBuffer;
  contentType: string;
  contentLength: number;
  etag: string;
  lastModified: Date;
  metadata: Record<string, string>;
}

export interface PutObjectResult {
  etag: string;
  versionId?: string;
}

export interface CopyObjectResult {
  etag: string;
  lastModified: Date;
  copySourceVersionId?: string;
  versionId?: string;
}

export interface DeleteObjectResult {
  deleteMarker?: boolean;
  versionId?: string;
}

export interface DeleteObjectsResult {
  deleted: Array<{
    key: string;
    versionId?: string;
    deleteMarker?: boolean;
    deleteMarkerVersionId?: string;
  }>;
  errors?: Array<{
    key: string;
    code: string;
    message: string;
  }>;
}

export interface S3Error {
  code: string;
  message: string;
  resource?: string;
  requestId: string;
}

// Content-Type mappings
export const CONTENT_TYPES: Record<string, string> = {
  // Images
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'png': 'image/png',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'svg': 'image/svg+xml',
  'ico': 'image/x-icon',
  'bmp': 'image/bmp',
  // Video
  'mp4': 'video/mp4',
  'webm': 'video/webm',
  'avi': 'video/x-msvideo',
  'mov': 'video/quicktime',
  'mkv': 'video/x-matroska',
  // Audio
  'mp3': 'audio/mpeg',
  'wav': 'audio/wav',
  'ogg': 'audio/ogg',
  'm4a': 'audio/mp4',
  // Documents
  'pdf': 'application/pdf',
  'doc': 'application/msword',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'xls': 'application/vnd.ms-excel',
  'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'ppt': 'application/vnd.ms-powerpoint',
  'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  // Text
  'txt': 'text/plain',
  'html': 'text/html',
  'css': 'text/css',
  'js': 'application/javascript',
  'json': 'application/json',
  'xml': 'application/xml',
  'csv': 'text/csv',
  // Archives
  'zip': 'application/zip',
  'tar': 'application/x-tar',
  'gz': 'application/gzip',
  'rar': 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  // Other
  'default': 'application/octet-stream',
};

export function getContentType(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() || '';
  return CONTENT_TYPES[ext] || CONTENT_TYPES['default'];
}

// File type classification for routing
export type FileCategory = 'image' | 'video' | 'document' | 'archive' | 'other';

export function categorizeFile(contentType: string): FileCategory {
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'video'; // Treat audio like video
  if (contentType.includes('pdf') || contentType.includes('document') || contentType.includes('sheet') || contentType.includes('presentation')) return 'document';
  if (contentType.includes('zip') || contentType.includes('tar') || contentType.includes('gzip') || contentType.includes('rar') || contentType.includes('7z')) return 'archive';
  return 'other';
}
