import type { UploadResult } from '../types';

export interface StorageProvider {
  name: string;
  upload(key: string, data: ArrayBuffer, contentType: string, options?: any): Promise<UploadResult>;
  download(key: string): Promise<ArrayBuffer>;
  delete(key: string): Promise<boolean>;
  getUrl(key: string): string;
  exists(key: string): Promise<boolean>;
  testConnection(): Promise<{ success: boolean; message?: string }>;
}

export interface FileMetadata {
  key: string;
  size: number;
  contentType: string;
  lastModified: Date;
  provider: string;
}

export type ContentType = 'image' | 'video' | 'document' | 'archive' | 'other';

export function getContentType(mimeType: string): ContentType {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('application/pdf') || 
      mimeType.includes('document') ||
      mimeType.includes('text/')) return 'document';
  if (mimeType.includes('zip') || 
      mimeType.includes('archive') ||
      mimeType.includes('tar') ||
      mimeType.includes('gz')) return 'archive';
  return 'other';
}
