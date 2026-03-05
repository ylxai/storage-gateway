/**
 * Storage Provider Interface
 */

import type { UploadResult, TransformOptions, Credentials, Env } from '../types';

export interface StorageProvider {
  readonly name: string;
  readonly type: 'cloudinary' | 'r2' | 'sufy';
  
  /**
   * Upload file
   */
  upload(key: string, data: ArrayBuffer, contentType: string, options?: UploadOptions): Promise<UploadResult>;
  
  /**
   * Download file
   */
  download(key: string): Promise<ArrayBuffer>;
  
  /**
   * Delete file
   */
  delete(key: string): Promise<boolean>;
  
  /**
   * Check if file exists
   */
  exists(key: string): Promise<boolean>;
  
  /**
   * Get file URL
   */
  getUrl(key: string): string;
  
  /**
   * Get transformed URL (provider-specific)
   */
  getTransformedUrl?(key: string, options: TransformOptions): string;
  
  /**
   * Get thumbnail URL
   */
  getThumbnailUrl?(key: string, width?: number, height?: number): string;
  
  /**
   * Test connection
   */
  testConnection(): Promise<{ success: boolean; message?: string }>;
}

export interface UploadOptions {
  folder?: string;
  publicId?: string;
  transform?: TransformOptions;
  metadata?: Record<string, string>;
  onProgress?: (progress: number) => void;
}

/**
 * Provider Factory
 */
export function createProvider(type: 'cloudinary' | 'r2' | 'sufy', credentials: Credentials): StorageProvider {
  switch (type) {
    case 'cloudinary':
      return new CloudinaryProvider(credentials as CloudinaryCredentials);
    case 'r2':
      return new R2Provider(credentials as R2Credentials);
    case 'sufy':
      return new SufyProvider(credentials as SufyCredentials);
    default:
      throw new Error(`Unknown provider type: ${type}`);
  }
}

// Import implementations
import { CloudinaryProvider, CloudinaryCredentials } from './cloudinary';
import { R2Provider, R2Credentials } from './r2';
import { SufyProvider, SufyCredentials } from './sufy';
