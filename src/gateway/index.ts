import { StorageProvider, FileMetadata, ContentType, getContentType } from './types';
import type { UploadResult } from '../types';
import { R2Provider } from '../providers/r2';
import { SufyProvider } from '../providers/sufy';
import { CloudinaryProvider } from '../providers/cloudinary';
import { GatewayConfig } from '../../config';

export class StorageGateway {
  private providers: Map<string, StorageProvider> = new Map();
  private config: GatewayConfig;

  constructor(config: GatewayConfig) {
    this.config = config;
    this.initializeProviders();
  }

  private initializeProviders() {
    for (const providerConfig of this.config.providers) {
      if (!providerConfig.enabled) continue;

      let provider: StorageProvider;

      switch (providerConfig.name) {
        case 'r2':
          provider = new R2Provider(providerConfig.config as any);
          break;
        case 'sufy':
          provider = new SufyProvider(providerConfig.config as any);
          break;
        case 'cloudinary':
          provider = new CloudinaryProvider(providerConfig.config as any);
          break;
        default:
          continue;
      }

      this.providers.set(providerConfig.name, provider);
    }
  }

  getProvider(name: string): StorageProvider | undefined {
    return this.providers.get(name);
  }

  private routeProvider(contentType: string): StorageProvider {
    const type = getContentType(contentType);
    const providerName = this.config.routing[type] || this.config.defaultProvider;
    
    const provider = this.providers.get(providerName);
    if (!provider) {
      return this.providers.get(this.config.defaultProvider)!;
    }
    
    return provider;
  }

  async upload(key: string, data: ArrayBuffer, contentType: string): Promise<UploadResult> {
    const provider = this.routeProvider(contentType);
    
    try {
      const result = await provider.upload(key, data, contentType);
      return result;
    } catch (error) {
      if (this.config.failover.enabled) {
        return this.failoverUpload(key, data, contentType, provider.name);
      }
      throw error;
    }
  }

  private async failoverUpload(
    key: string, 
    data: ArrayBuffer, 
    contentType: string,
    failedProvider: string
  ): Promise<UploadResult> {
    const sortedProviders = this.config.providers
      .filter(p => p.enabled && p.name !== failedProvider)
      .sort((a, b) => a.priority - b.priority);

    let lastError: Error | null = null;

    for (const providerConfig of sortedProviders) {
      const provider = this.providers.get(providerConfig.name);
      if (!provider) continue;

      for (let attempt = 0; attempt < this.config.failover.maxRetries; attempt++) {
        try {
          const result = await provider.upload(key, data, contentType);
          return result;
        } catch (error) {
          lastError = error as Error;
          await this.delay(this.config.failover.retryDelay * Math.pow(2, attempt));
        }
      }
    }

    throw new Error(`All providers failed. Last error: ${lastError?.message}`);
  }

  async uploadToProvider(key: string, data: ArrayBuffer, contentType: string, providerName: string): Promise<UploadResult> {
    const provider = this.providers.get(providerName);
    
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }

    return provider.upload(key, data, contentType);
  }

  async download(key: string, preferredProvider?: string): Promise<ArrayBuffer> {
    if (preferredProvider) {
      const provider = this.providers.get(preferredProvider);
      if (provider && await provider.exists(key)) {
        return provider.download(key);
      }
    }

    for (const provider of this.providers.values()) {
      if (await provider.exists(key)) {
        return provider.download(key);
      }
    }

    throw new Error(`File ${key} not found in any provider`);
  }

  async delete(key: string): Promise<void> {
    const deletePromises = Array.from(this.providers.values()).map(
      provider => provider.delete(key).catch(() => {})
    );
    
    await Promise.all(deletePromises);
  }

  async getFileUrl(key: string, providerName?: string): Promise<string> {
    if (providerName) {
      const provider = this.providers.get(providerName);
      if (provider && await provider.exists(key)) {
        return provider.getUrl(key);
      }
    }

    for (const provider of this.providers.values()) {
      if (await provider.exists(key)) {
        return provider.getUrl(key);
      }
    }

    throw new Error(`File ${key} not found in any provider`);
  }

  async listFiles(): Promise<FileMetadata[]> {
    const results: FileMetadata[] = [];
    
    for (const provider of this.providers.values()) {
      results.push({
        key: '',
        size: 0,
        contentType: '',
        lastModified: new Date(),
        provider: provider.name,
      });
    }
    
    return results;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
