/**
 * Storage Gateway Types
 */

// ============================================
// Provider Types
// ============================================

export type Provider = 'cloudinary' | 'r2' | 'sufy';

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl?: string;
}

export interface SufyCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  region: string;
  spaceId: string;
  publicUrl?: string;
}

export type Credentials = CloudinaryCredentials | R2Credentials | SufyCredentials;

// ============================================
// Account Types
// ============================================

export interface Account {
  id: string;
  vendorId?: string;  // Optional for backward compatibility
  provider: Provider;
  name: string;
  credentials: Credentials;
  isDefault: boolean;
  isActive: boolean;
  priority: number;
  storageUsed: number;
  storageLimit?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAccountInput {
  vendorId?: string;
  provider: Provider;
  name: string;
  credentials: Credentials;
  isDefault?: boolean;
  priority?: number;
  storageLimit?: number;
}

export interface UpdateAccountInput {
  name?: string;
  credentials?: Partial<Credentials>;
  isDefault?: boolean;
  isActive?: boolean;
  priority?: number;
  storageLimit?: number;
}

// ============================================
// Routing Rule Types
// ============================================

export type FileType = 'image' | 'video' | 'document' | 'archive' | 'raw' | 'all';

export interface RoutingCondition {
  fileType?: FileType;
  extensions?: string[];
  minSize?: number;
  maxSize?: number;
  mimeType?: string;
}

export interface TransformOptions {
  width?: number;
  height?: number;
  fit?: 'crop' | 'fill' | 'scale' | 'pad' | 'limit';
  format?: 'webp' | 'avif' | 'jpg' | 'png' | 'auto';
  quality?: string | number;
  effect?: string;
  watermark?: string;
}

export interface RoutingAction {
  primaryAccount: string;
  backupAccount?: string;
  transform?: TransformOptions;
  autoBackup?: boolean;
}

export interface RoutingRule {
  id: string;
  vendorId?: string;
  name: string;
  description?: string;
  condition: RoutingCondition;
  action: RoutingAction;
  priority: number;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

// ============================================
// File Types
// ============================================

export interface FileRecord {
  id: string;
  key: string;
  accountId: string;
  provider: Provider;
  filename: string;
  size: number;
  contentType: string;
  width?: number;
  height?: number;
  url: string;
  thumbnailUrl?: string;
  originalUrl?: string;  // R2 URL for original file download
  transformOptions?: TransformOptions;
  backupAccountId?: string;
  backupUrl?: string;
  backupStatus: 'none' | 'pending' | 'completed' | 'failed';
  metadata?: Record<string, any>;
  createdAt: number;
  updatedAt: number;
  lastAccessedAt?: number;
}

export interface UploadResult {
  id: string;
  key: string;
  url: string;
  thumbnailUrl?: string;
  originalUrl?: string;  // R2 URL for original file download
  provider: Provider;
  accountId: string;
  size: number;
  contentType: string;
  width?: number;
  height?: number;
  etag?: string;
  backup?: {
    provider: Provider;
    accountId: string;
    url: string;
  };
}

// ============================================
// Album Types
// ============================================

export interface Album {
  id: string;
  name: string;
  description?: string;
  parentId?: string;
  coverFileId?: string;
  fileCount: number;
  totalSize: number;
  createdAt: number;
  updatedAt: number;
}

// ============================================
// API Types
// ============================================

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

// ============================================
// Environment/Bindings
// ============================================

export interface Env {
  DB: D1Database;
  CACHE: KVNamespace;  // KV for caching
  ENV: string;
  
  // Security
  ENCRYPTION_KEY?: string;       // For encrypting credentials (32+ chars recommended)
  ALLOWED_ORIGINS?: string;      // Comma-separated list of allowed CORS origins
  ALLOWED_REDIRECT_HOSTS?: string; // Comma-separated list of allowed redirect hosts
  API_KEY?: string;              // Master API key (for initial setup)
  
  // Rate Limiting
  RATE_LIMIT_REQUESTS?: string;  // Max requests per window (default: 100)
  RATE_LIMIT_WINDOW?: string;    // Window in ms (default: 60000)
  
  // Legacy env vars (for backward compatibility)
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  R2_PUBLIC_URL?: string;
  
  SUFY_ACCESS_KEY_ID?: string;
  SUFY_SECRET_ACCESS_KEY?: string;
  SUFY_BUCKET_NAME?: string;
  SUFY_REGION?: string;
  SUFY_SPACE_ID?: string;
  SUFY_PUBLIC_URL?: string;
  
  CLOUDINARY_CLOUD_NAME?: string;
  CLOUDINARY_API_KEY?: string;
  CLOUDINARY_API_SECRET?: string;
  
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  S3_REGION?: string;
  S3_PUBLIC_ACCESS?: string;
}

// ============================================
// Utility Types
// ============================================

export const FILE_TYPE_MIME: Record<FileType, string[]> = {
  image: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml', 'image/tiff', 'image/bmp'],
  video: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska'],
  document: ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'],
  archive: ['application/zip', 'application/x-tar', 'application/gzip', 'application/x-rar-compressed'],
  raw: ['image/raw', 'image/cr2', 'image/nef', 'image/arw', 'application/x-dcraw'],
  all: ['*'],
};

export const EXTENSION_MIME: Record<string, string> = {
  // Images
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  tif: 'image/tiff',
  ico: 'image/x-icon',
  // Raw
  raw: 'image/raw',
  cr2: 'image/cr2',
  nef: 'image/nef',
  arw: 'image/arw',
  // Video
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  // Audio
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  // Documents
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  // Archives
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  rar: 'application/x-rar-compressed',
  '7z': 'application/x-7z-compressed',
};

export function getMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  return EXTENSION_MIME[ext] || 'application/octet-stream';
}

export function detectFileType(mimeType: string): FileType {
  for (const [type, mimes] of Object.entries(FILE_TYPE_MIME)) {
    if (type !== 'all' && mimes.some(m => mimeType.startsWith(m.split('/')[0]))) {
      return type as FileType;
    }
  }
  
  // Check specific mime types
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'video'; // Audio treated as video
  if (mimeType.includes('pdf') || mimeType.includes('document') || mimeType.includes('sheet')) return 'document';
  if (mimeType.includes('zip') || mimeType.includes('tar') || mimeType.includes('gzip') || mimeType.includes('rar')) return 'archive';
  
  return 'all';
}
