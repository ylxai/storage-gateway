/**
 * Cloudinary Provider Implementation
 * Full features: upload, transform, VIESUS, watermark, face detection
 */

import type { UploadResult, TransformOptions } from '../types';

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder?: string;
}

export class CloudinaryProvider {
  readonly name: string;
  readonly type = 'cloudinary' as const;
  
  private cloudName: string;
  private apiKey: string;
  private apiSecret: string;
  private folder?: string;
  
  constructor(credentials: CloudinaryCredentials) {
    this.cloudName = credentials.cloudName;
    this.apiKey = credentials.apiKey;
    this.apiSecret = credentials.apiSecret;
    this.folder = credentials.folder;
    this.name = `cloudinary-${this.cloudName}`;
  }
  
  async upload(key: string, data: ArrayBuffer, contentType: string, options?: { 
    folder?: string;
    publicId?: string;
    transform?: TransformOptions;
  }): Promise<UploadResult> {
    const timestamp = Math.round(Date.now() / 1000);
    const folder = options?.folder || this.folder || 'uploads';
    const publicId = options?.publicId || this.extractPublicId(key);
    
    // Build signature
    const signature = await this.generateSignature({
      folder,
      public_id: publicId,
      timestamp: timestamp.toString(),
    });
    
    // Build form data
    const formData = new FormData();
    formData.append('file', new Blob([data], { type: contentType }));
    formData.append('api_key', this.apiKey);
    formData.append('timestamp', timestamp.toString());
    formData.append('signature', signature);
    formData.append('folder', folder);
    formData.append('public_id', publicId);
    
    // Upload
    const response = await fetch(`https://api.cloudinary.com/v1_1/${this.cloudName}/auto/upload`, {
      method: 'POST',
      body: formData,
    });
    
    if (!response.ok) {
      const error = await response.json() as { error?: { message?: string } };
      throw new Error(error.error?.message || 'Upload failed');
    }
    
    const result = await response.json() as {
      public_id: string;
      secure_url: string;
      width: number;
      height: number;
      bytes: number;
      format: string;
      resource_type: string;
    };
    
    return {
      id: result.public_id,
      key: result.public_id,
      url: result.secure_url,
      thumbnailUrl: this.getThumbnailUrl(result.public_id),
      provider: 'cloudinary',
      accountId: this.name,
      size: result.bytes,
      contentType: `${result.resource_type}/${result.format}`,
      width: result.width,
      height: result.height,
    };
  }

  async generateSignature(params: Record<string, string>): Promise<string> {
    const sortedParams = Object.keys(params)
      .sort()
      .map(key => `${key}=${params[key]}`)
      .join('&');
    
    const signatureString = sortedParams + this.apiSecret;
    return await this.sha1Hash(signatureString);
  }
  
  async download(key: string): Promise<ArrayBuffer> {
    const url = this.getUrl(key);
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`Download failed: ${response.statusText}`);
    }
    
    return response.arrayBuffer();
  }
  
  async delete(key: string): Promise<boolean> {
    const timestamp = Math.round(Date.now() / 1000);
    const publicId = this.getFullPublicId(key);
    const signature = await this.sha1Hash(`public_id=${publicId}&timestamp=${timestamp}${this.apiSecret}`);
    
    const formData = new FormData();
    formData.append('public_id', publicId);
    formData.append('api_key', this.apiKey);
    formData.append('timestamp', timestamp.toString());
    formData.append('signature', signature);
    
    const response = await fetch(`https://api.cloudinary.com/v1_1/${this.cloudName}/image/destroy`, {
      method: 'POST',
      body: formData,
    });
    
    const result = await response.json() as { result?: string };
    return result.result === 'ok';
  }
  
  async exists(key: string): Promise<boolean> {
    try {
      const url = this.getUrl(key);
      const response = await fetch(url, { method: 'HEAD' });
      return response.ok;
    } catch {
      return false;
    }
  }
  
  getUrl(key: string): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/${publicId}`;
  }
  
  getTransformedUrl(key: string, options: TransformOptions): string {
    const publicId = this.getFullPublicId(key);
    const transforms = this.buildTransformString(options);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/${transforms}/${publicId}`;
  }
  
  getThumbnailUrl(key: string, width = 200, height = 200): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/c_fill,g_auto,w_${width},h_${height},f_auto,q_auto/${publicId}`;
  }
  
  // ============ Cloudinary-specific features ============
  
  /**
   * Get VIESUS AI-enhanced URL
   */
  getViesusUrl(key: string): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/e_viesus_correct,q_auto/${publicId}`;
  }
  
  /**
   * Get face-detection auto-crop URL
   */
  getFaceCropUrl(key: string, width: number, height: number): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/c_fill,g_face,w_${width},h_${height},f_auto,q_auto/${publicId}`;
  }
  
  /**
   * Get watermarked URL
   */
  getWatermarkedUrl(key: string, watermarkPublicId: string, opacity = 50, gravity = 'south_east'): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/l_${watermarkPublicId},o_${opacity},g_${gravity}/${publicId}`;
  }
  
  /**
   * Get text-watermarked URL
   */
  getTextWatermarkedUrl(key: string, text: string, fontSize = 30, color = 'white', opacity = 50): string {
    const publicId = this.getFullPublicId(key);
    const encodedText = encodeURIComponent(text);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/l_text:Arial_${fontSize}_${color}:${encodedText},o_${opacity},g_south_east,x_10,y_10/${publicId}`;
  }
  
  /**
   * Get blurred URL
   */
  getBlurredUrl(key: string, radius = 100): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/e_blur:${radius}/${publicId}`;
  }
  
  /**
   * Get grayscale URL
   */
  getGrayscaleUrl(key: string): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/e_grayscale/${publicId}`;
  }
  
  /**
   * Get rounded/circular crop URL
   */
  getRoundedUrl(key: string, width: number, height: number): string {
    const publicId = this.getFullPublicId(key);
    return `https://res.cloudinary.com/${this.cloudName}/image/upload/c_fill,g_auto,w_${width},h_${height},r_max,f_auto,q_auto/${publicId}`;
  }
  
  /**
   * Test connection to Cloudinary
   */
  async testConnection(): Promise<{ success: boolean; message?: string }> {
    try {
      const timestamp = Math.round(Date.now() / 1000);
      const signature = await this.sha1Hash(`timestamp=${timestamp}${this.apiSecret}`);
      
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${this.cloudName}/image/tags?api_key=${this.apiKey}&timestamp=${timestamp}&signature=${signature}`
      );
      
      if (response.ok) {
        return { success: true, message: 'Connected to Cloudinary successfully' };
      } else {
        return { success: false, message: 'Authentication failed' };
      }
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'Connection failed' };
    }
  }
  
  // ============ Helper methods ============
  
  private getFullPublicId(key: string): string {
    if (key.includes('/')) return key; // Already includes folder
    const cleanKey = this.extractPublicId(key);
    return this.folder ? `${this.folder}/${cleanKey}` : cleanKey;
  }
  
  private extractPublicId(key: string): string {
    // Remove file extension and folder prefix if any
    return key.replace(/\.[^.]+$/, '').split('/').pop() || key;
  }
  
  private buildTransformString(options: TransformOptions): string {
    const parts: string[] = [];
    
    if (options.width) parts.push(`w_${options.width}`);
    if (options.height) parts.push(`h_${options.height}`);
    if (options.fit) parts.push(`c_${options.fit}`);
    if (options.format && options.format !== 'auto') parts.push(`f_${options.format}`);
    if (options.format === 'auto') parts.push('f_auto');
    if (options.quality) {
      const q = typeof options.quality === 'number' ? options.quality : options.quality;
      parts.push(`q_${q}`);
    }
    if (options.effect) parts.push(`e_${options.effect}`);
    
    // Defaults
    if (!parts.some(p => p.startsWith('f_'))) parts.push('f_auto');
    if (!parts.some(p => p.startsWith('q_'))) parts.push('q_auto:good');
    
    return parts.join(',');
  }
  
  private async sha1Hash(message: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(message);
    const hashBuffer = await crypto.subtle.digest('SHA-1', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
}
