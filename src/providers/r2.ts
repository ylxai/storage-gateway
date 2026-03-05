/**
 * R2 Provider Implementation
 * S3-compatible, no egress fees, fast access
 */

import type { UploadResult, TransformOptions } from '../types';

export interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl?: string;
}

export interface MultipartUpload {
  uploadId: string;
  key: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export class R2Provider {
  readonly name: string;
  readonly type = 'r2' as const;
  
  private accountId: string;
  private accessKeyId: string;
  private secretAccessKey: string;
  private bucketName: string;
  private publicUrl?: string;
  
  constructor(credentials: R2Credentials) {
    this.accountId = credentials.accountId;
    this.accessKeyId = credentials.accessKeyId;
    this.secretAccessKey = credentials.secretAccessKey;
    this.bucketName = credentials.bucketName;
    this.publicUrl = credentials.publicUrl;
    this.name = `r2-${this.bucketName}`;
  }
  
  private getEndpoint(): string {
    return `https://${this.accountId}.r2.cloudflarestorage.com`;
  }
  
  async upload(key: string, data: ArrayBuffer, contentType: string, options?: {
    cacheControl?: string;
    metadata?: Record<string, string>;
  }): Promise<UploadResult> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}`;
    
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Length': data.byteLength.toString(),
    };
    
    if (options?.cacheControl) {
      headers['Cache-Control'] = options.cacheControl;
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
      throw new Error(`R2 upload failed: ${response.statusText} - ${errorText}`);
    }
    
    const etag = response.headers.get('ETag')?.replace(/"/g, '') || '';
    
    return {
      id: key,
      key,
      url: this.getUrl(key),
      provider: 'r2',
      accountId: this.name,
      size: data.byteLength,
      contentType,
    };
  }
  
  async download(key: string): Promise<ArrayBuffer> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}`;
    const response = await fetch(url);
    
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`File not found: ${key}`);
      }
      throw new Error(`R2 download failed: ${response.statusText}`);
    }
    
    return response.arrayBuffer();
  }
  
  async delete(key: string): Promise<boolean> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}`;
    const response = await fetch(url, { method: 'DELETE' });
    
    // 204 = success, 404 = already deleted
    return response.status === 204 || response.status === 404;
  }
  
  async exists(key: string): Promise<boolean> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}`;
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok;
  }
  
  getUrl(key: string): string {
    if (this.publicUrl) {
      return `${this.publicUrl}/${key}`;
    }
    return `${this.getEndpoint()}/${this.bucketName}/${key}`;
  }
  
  /**
   * Get signed URL for temporary access
   */
  getSignedUrl(key: string, expiresIn: number = 3600): string {
    // For R2, we need to generate a pre-signed URL
    // This is a simplified version - in production, use proper AWS SigV4
    const expires = Math.floor(Date.now() / 1000) + expiresIn;
    return `${this.getUrl(key)}?expires=${expires}`;
  }
  
  /**
   * Test connection to R2
   */
  async testConnection(): Promise<{ success: boolean; message?: string }> {
    try {
      const url = `${this.getEndpoint()}/${this.bucketName}/?max-keys=0`;
      const response = await fetch(url, { method: 'GET' });
      
      if (response.ok || response.status === 200) {
        return { success: true, message: 'Connected to R2 successfully' };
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
   * Get file metadata
   */
  async getMetadata(key: string): Promise<Record<string, string> | null> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}`;
    const response = await fetch(url, { method: 'HEAD' });
    
    if (!response.ok) return null;
    
    const metadata: Record<string, string> = {};
    response.headers.forEach((value, header) => {
      if (header.startsWith('x-amz-meta-')) {
        metadata[header.replace('x-amz-meta-', '')] = value;
      }
    });
    
    return metadata;
  }
  
  /**
   * Copy file within R2 (for backup/sync)
   */
  async copy(sourceKey: string, destKey: string): Promise<boolean> {
    const sourceUrl = `${this.getEndpoint()}/${this.bucketName}/${sourceKey}`;
    const destUrl = `${this.getEndpoint()}/${this.bucketName}/${destKey}`;
    
    const response = await fetch(destUrl, {
      method: 'PUT',
      headers: {
        'x-amz-copy-source': `${this.bucketName}/${sourceKey}`,
      },
    });
    
    return response.ok;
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
    metadata?: Record<string, string>
  ): Promise<MultipartUpload> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}?uploads`;
    
    const headers: Record<string, string> = {
      'Content-Type': contentType,
    };
    
    if (metadata) {
      for (const [k, v] of Object.entries(metadata)) {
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
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}?partNumber=${partNumber}&uploadId=${uploadId}`;
    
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
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}?uploadId=${uploadId}`;
    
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
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}?uploadId=${uploadId}`;
    
    const response = await fetch(url, {
      method: 'DELETE',
    });
    
    return response.ok || response.status === 204;
  }
  
  /**
   * List parts of a multipart upload
   */
  async listParts(
    key: string, 
    uploadId: string
  ): Promise<UploadedPart[]> {
    const url = `${this.getEndpoint()}/${this.bucketName}/${key}?uploadId=${uploadId}`;
    
    const response = await fetch(url, {
      method: 'GET',
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to list parts: ${response.statusText} - ${errorText}`);
    }
    
    // Parse XML response
    const xmlText = await response.text();
    const parts: UploadedPart[] = [];
    
    // Simple XML parsing for parts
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
  
  /**
   * List all multipart uploads in progress
   */
  async listMultipartUploads(): Promise<Array<{ uploadId: string; key: string; initiated: number }>> {
    const url = `${this.getEndpoint()}/${this.bucketName}/?uploads`;
    
    const response = await fetch(url, {
      method: 'GET',
    });
    
    if (!response.ok) {
      return [];
    }
    
    const xmlText = await response.text();
    const uploads: Array<{ uploadId: string; key: string; initiated: number }> = [];
    
    // Simple XML parsing for uploads
    const uploadMatches = xmlText.matchAll(/<Upload>\s*<UploadId>([^<]+)<\/UploadId>\s*<Key>([^<]+)<\/Key>\s*<Initiated>([^<]+)<\/Initiated>\s*<\/Upload>/g);
    
    for (const match of uploadMatches) {
      uploads.push({
        uploadId: match[1],
        key: match[2],
        initiated: new Date(match[3]).getTime() / 1000,
      });
    }
    
    return uploads;
  }
}
