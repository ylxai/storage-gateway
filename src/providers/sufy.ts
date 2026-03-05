/**
 * Sufy Provider Implementation
 * S3-compatible archive storage with multiple storage classes
 */

import type { UploadResult, TransformOptions } from '../types';

export interface SufyCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  region: string;
  spaceId: string;
  publicUrl?: string;
}

export type SufyStorageClass = 'STANDARD' | 'IA' | 'ARCHIVE' | 'DEEP_ARCHIVE';

export interface MultipartUpload {
  uploadId: string;
  key: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export class SufyProvider {
  readonly name: string;
  readonly type = 'sufy' as const;
  
  private accessKeyId: string;
  private secretAccessKey: string;
  private bucketName: string;
  private region: string;
  private spaceId: string;
  private publicUrl?: string;
  
  constructor(credentials: SufyCredentials) {
    this.accessKeyId = credentials.accessKeyId;
    this.secretAccessKey = credentials.secretAccessKey;
    this.bucketName = credentials.bucketName;
    this.region = credentials.region;
    this.spaceId = credentials.spaceId;
    this.publicUrl = credentials.publicUrl;
    this.name = `sufy-${this.bucketName}`;
  }
  
  private getEndpoint(): string {
    return `https://${this.bucketName}.${this.region}.sufybkt.com`;
  }
  
  async upload(key: string, data: ArrayBuffer, contentType: string, options?: {
    storageClass?: SufyStorageClass;
    metadata?: Record<string, string>;
  }): Promise<UploadResult> {
    const url = `${this.getEndpoint()}/${key}`;
    
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Length': data.byteLength.toString(),
    };
    
    // Set storage class for archival
    if (options?.storageClass) {
      headers['x-amz-storage-class'] = options.storageClass;
    }
    
    // Add metadata headers
    if (options?.metadata) {
      for (const [k, v] of Object.entries(options.metadata)) {
        headers[`x-amz-meta-${k}`] = v;
      }
    }
    
    const response = await fetch(url, {
      method: 'PUT',
      headers,
      body: data,
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Sufy upload failed: ${response.statusText} - ${errorText}`);
    }
    
    return {
      id: key,
      key,
      url: this.getUrl(key),
      provider: 'sufy',
      accountId: this.name,
      size: data.byteLength,
      contentType,
    };
  }
  
  async download(key: string): Promise<ArrayBuffer> {
    const url = `${this.getEndpoint()}/${key}`;
    const response = await fetch(url);
    
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`File not found: ${key}`);
      }
      throw new Error(`Sufy download failed: ${response.statusText}`);
    }
    
    return response.arrayBuffer();
  }
  
  async delete(key: string): Promise<boolean> {
    const url = `${this.getEndpoint()}/${key}`;
    const response = await fetch(url, { method: 'DELETE' });
    
    return response.status === 204 || response.status === 404;
  }
  
  async exists(key: string): Promise<boolean> {
    const url = `${this.getEndpoint()}/${key}`;
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok;
  }
  
  getUrl(key: string): string {
    if (this.publicUrl) {
      return `${this.publicUrl}/${key}`;
    }
    return `${this.getEndpoint()}/${key}`;
  }
  
  /**
   * Set storage class for a file (for lifecycle management)
   */
  async setStorageClass(key: string, storageClass: SufyStorageClass): Promise<boolean> {
    const url = `${this.getEndpoint()}/${key}?storageClass`;
    
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        'x-amz-storage-class': storageClass,
        'x-amz-copy-source': `/${this.bucketName}/${key}`,
      },
    });
    
    return response.ok;
  }
  
  /**
   * Get storage class of a file
   */
  async getStorageClass(key: string): Promise<SufyStorageClass | null> {
    const url = `${this.getEndpoint()}/${key}`;
    const response = await fetch(url, { method: 'HEAD' });
    
    if (!response.ok) return null;
    
    return response.headers.get('x-amz-storage-class') as SufyStorageClass || 'STANDARD';
  }
  
  /**
   * Test connection to Sufy
   */
  async testConnection(): Promise<{ success: boolean; message?: string }> {
    try {
      const url = `${this.getEndpoint()}/?max-keys=0`;
      const response = await fetch(url, { method: 'GET' });
      
      if (response.ok || response.status === 200) {
        return { success: true, message: 'Connected to Sufy successfully' };
      } else if (response.status === 403) {
        return { success: false, message: 'Access denied - check credentials' };
      } else if (response.status === 404) {
        return { success: false, message: 'Bucket not found' };
      } else {
        return { success: false, message: `Connection failed: ${response.statusText}` };
      }
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'Connection failed' };
    }
  }
  
  /**
   * Upload with archive storage class (cold storage)
   */
  async uploadToArchive(key: string, data: ArrayBuffer, contentType: string): Promise<UploadResult> {
    return this.upload(key, data, contentType, { storageClass: 'ARCHIVE' });
  }
  
  /**
   * Upload with deep archive storage class (coldest storage)
   */
  async uploadToDeepArchive(key: string, data: ArrayBuffer, contentType: string): Promise<UploadResult> {
    return this.upload(key, data, contentType, { storageClass: 'DEEP_ARCHIVE' });
  }
  
  /**
   * Upload with IA (Infrequent Access) storage class
   */
  async uploadToIA(key: string, data: ArrayBuffer, contentType: string): Promise<UploadResult> {
    return this.upload(key, data, contentType, { storageClass: 'IA' });
  }
  
  /**
   * Copy file within Sufy (for backup/sync)
   */
  async copy(sourceKey: string, destKey: string, storageClass?: SufyStorageClass): Promise<boolean> {
    const destUrl = `${this.getEndpoint()}/${destKey}`;
    
    const headers: Record<string, string> = {
      'x-amz-copy-source': `${this.bucketName}/${sourceKey}`,
    };
    
    if (storageClass) {
      headers['x-amz-storage-class'] = storageClass;
    }
    
    const response = await fetch(destUrl, {
      method: 'PUT',
      headers,
    });
    
    return response.ok;
  }
  
  /**
   * Restore object from archive (temporary access)
   */
  async restoreFromArchive(key: string, days: number = 7): Promise<boolean> {
    const url = `${this.getEndpoint()}/${key}?restore`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/xml',
      },
      body: `<RestoreRequest><Days>${days}</Days></RestoreRequest>`,
    });
    
    // 202 = accepted, 200 = already restored
    return response.status === 202 || response.status === 200;
  }
  
  /**
   * Check restore status
   */
  async getRestoreStatus(key: string): Promise<'not-archived' | 'restoring' | 'restored' | 'not-found'> {
    const url = `${this.getEndpoint()}/${key}`;
    const response = await fetch(url, { method: 'HEAD' });
    
    if (!response.ok) return 'not-found';
    
    const restoreHeader = response.headers.get('x-amz-restore');
    
    if (!restoreHeader) return 'not-archived';
    if (restoreHeader.includes('ongoing-request="true"')) return 'restoring';
    return 'restored';
  }
  
  // ============================================
  // Multipart Upload Methods
  // ============================================
  
  /**
   * Initialize a multipart upload
   */
  async createMultipartUpload(
    key: string, 
    contentType: string,
    options?: { storageClass?: SufyStorageClass; metadata?: Record<string, string> }
  ): Promise<MultipartUpload> {
    const url = `${this.getEndpoint()}/${key}?uploads`;
    
    const headers: Record<string, string> = {
      'Content-Type': contentType,
    };
    
    if (options?.storageClass) {
      headers['x-amz-storage-class'] = options.storageClass;
    }
    
    if (options?.metadata) {
      for (const [k, v] of Object.entries(options.metadata)) {
        headers[`x-amz-meta-${k}`] = v;
      }
    }
    
    const response = await fetch(url, {
      method: 'POST',
      headers,
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to initiate multipart upload: ${response.statusText} - ${errorText}`);
    }
    
    // Parse upload ID from XML response
    const xmlText = await response.text();
    const uploadIdMatch = xmlText.match(/<UploadId>([^<]+)<\/UploadId>/);
    
    if (!uploadIdMatch) {
      throw new Error('Failed to parse upload ID from response');
    }
    
    return {
      uploadId: uploadIdMatch[1],
      key,
    };
  }
  
  /**
   * Upload a single part
   */
  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    data: ArrayBuffer
  ): Promise<UploadedPart> {
    const url = `${this.getEndpoint()}/${key}?partNumber=${partNumber}&uploadId=${uploadId}`;
    
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Length': data.byteLength.toString(),
      },
      body: data,
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to upload part ${partNumber}: ${response.statusText} - ${errorText}`);
    }
    
    const etag = response.headers.get('ETag')?.replace(/"/g, '') || '';
    
    if (!etag) {
      throw new Error('No ETag returned for part');
    }
    
    return {
      partNumber,
      etag,
      size: data.byteLength,
    };
  }
  
  /**
   * Complete a multipart upload
   */
  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: UploadedPart[]
  ): Promise<{ key: string; location: string; etag: string }> {
    const url = `${this.getEndpoint()}/${key}?uploadId=${uploadId}`;
    
    // Build XML for completing multipart upload
    const partsXml = parts
      .sort((a, b) => a.partNumber - b.partNumber)
      .map(p => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>"${p.etag}"</ETag></Part>`)
      .join('');
    
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
${partsXml}
</CompleteMultipartUpload>`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/xml',
      },
      body,
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to complete multipart upload: ${response.statusText} - ${errorText}`);
    }
    
    // Parse response
    const xmlText = await response.text();
    const etagMatch = xmlText.match(/<ETag>([^<]+)<\/ETag>/);
    const locationMatch = xmlText.match(/<Location>([^<]+)<\/Location>/);
    
    return {
      key,
      location: locationMatch ? locationMatch[1] : this.getUrl(key),
      etag: etagMatch ? etagMatch[1].replace(/"/g, '') : '',
    };
  }
  
  /**
   * Abort a multipart upload
   */
  async abortMultipartUpload(key: string, uploadId: string): Promise<boolean> {
    const url = `${this.getEndpoint()}/${key}?uploadId=${uploadId}`;
    
    const response = await fetch(url, {
      method: 'DELETE',
    });
    
    return response.ok || response.status === 204;
  }
  
  /**
   * List parts of a multipart upload
   */
  async listParts(key: string, uploadId: string): Promise<UploadedPart[]> {
    const url = `${this.getEndpoint()}/${key}?uploadId=${uploadId}`;
    
    const response = await fetch(url, {
      method: 'GET',
    });
    
    if (!response.ok) {
      return [];
    }
    
    // Parse XML response
    const xmlText = await response.text();
    const parts: UploadedPart[] = [];
    
    const partMatches = xmlText.matchAll(/<Part>\s*<PartNumber>(\d+)<\/PartNumber>\s*<ETag>"?([^"<]+)"?<\/ETag>\s*<Size>(\d+)<\/Size>\s*<\/Part>/g);
    
    for (const match of partMatches) {
      parts.push({
        partNumber: parseInt(match[1]),
        etag: match[2],
        size: parseInt(match[3]),
      });
    }
    
    return parts;
  }
}
