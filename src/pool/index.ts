import { StorageGateway } from '../gateway';
import { FileMetadata } from '../gateway/types';

export interface TierConfig {
  name: 'hot' | 'warm' | 'cold' | 'transform';
  provider: 'r2' | 'sufy' | 'cloudinary';
  maxAge?: number;
  maxSize?: number;
}

export interface PoolConfig {
  tiers: TierConfig[];
  autoTier: boolean;
  cleanupEnabled: boolean;
}

export interface FileRegistryEntry {
  key: string;
  contentType: string;
  size: number;
  createdAt: Date;
  lastAccessed: Date;
  lastMoved?: Date;
  currentTier: 'hot' | 'warm' | 'cold' | 'transform';
  provider: string;
  uploadedAt?: number;
}

export interface PoolStats {
  totalFiles: number;
  byTier: Record<string, number>;
  byProvider: Record<string, number>;
  totalSize: number;
}

/**
 * File Registry for tracking file metadata and location
 */
export class FileRegistry {
  private registry: Map<string, FileRegistryEntry> = new Map();

  /**
   * Register a new file
   */
  register(key: string, entry: Partial<FileRegistryEntry> & { size: number; provider: string }): void {
    this.registry.set(key, {
      key,
      contentType: entry.contentType || 'application/octet-stream',
      size: entry.size,
      createdAt: entry.createdAt || new Date(),
      lastAccessed: new Date(),
      currentTier: entry.currentTier || 'hot',
      provider: entry.provider,
      uploadedAt: entry.uploadedAt || Date.now(),
    });
  }

  /**
   * Get file entry
   */
  get(key: string): FileRegistryEntry | undefined {
    return this.registry.get(key);
  }

  /**
   * Remove file entry
   */
  remove(key: string): boolean {
    return this.registry.delete(key);
  }

  /**
   * Check if file exists
   */
  has(key: string): boolean {
    return this.registry.has(key);
  }

  /**
   * Get all entries
   */
  getAll(): Map<string, FileRegistryEntry> {
    return new Map(this.registry);
  }

  /**
   * Update file entry
   */
  update(key: string, updates: Partial<FileRegistryEntry>): boolean {
    const entry = this.registry.get(key);
    if (!entry) return false;
    
    this.registry.set(key, { ...entry, ...updates });
    return true;
  }

  /**
   * Update last accessed time
   */
  touch(key: string): void {
    const entry = this.registry.get(key);
    if (entry) {
      entry.lastAccessed = new Date();
    }
  }

  /**
   * Get registry size
   */
  size(): number {
    return this.registry.size;
  }
}

export class StoragePool {
  private gateway: StorageGateway;
  private config: PoolConfig;
  public fileRegistry: FileRegistry;

  constructor(gateway: StorageGateway, config: PoolConfig, registry?: FileRegistry) {
    this.gateway = gateway;
    this.config = config;
    this.fileRegistry = registry || new FileRegistry();
  }

  async upload(key: string, data: ArrayBuffer, contentType: string): Promise<any> {
    const result = await this.gateway.upload(key, data, contentType);
    
    this.fileRegistry.register(key, {
      size: data.byteLength,
      provider: result.provider,
      contentType,
    });

    return result;
  }

  async moveToTier(key: string, targetTier: 'hot' | 'warm' | 'cold' | 'transform'): Promise<void> {
    const entry = this.fileRegistry.get(key);
    if (!entry) {
      throw new Error(`File ${key} not found in registry`);
    }

    const currentProvider = this.gateway.getProvider(entry.provider);
    if (!currentProvider) {
      throw new Error(`Provider ${entry.provider} not found`);
    }

    const targetProviderConfig = this.config.tiers.find(t => t.name === targetTier);
    if (!targetProviderConfig) {
      throw new Error(`Tier ${targetTier} not found`);
    }

    const targetProvider = this.gateway.getProvider(targetProviderConfig.provider);
    if (!targetProvider) {
      throw new Error(`Provider ${targetProviderConfig.provider} not found`);
    }

    const data = await currentProvider.download(key);
    
    await targetProvider.upload(key, data, entry.contentType);
    
    if (targetProviderConfig.provider === 'sufy') {
      const sufy = targetProvider as any;
      const storageClass = targetTier === 'cold' ? 'DEEP_ARCHIVE' : targetTier === 'warm' ? 'IA' : 'STANDARD';
      await sufy.setStorageClass(key, storageClass);
    }

    this.fileRegistry.update(key, {
      currentTier: targetTier,
      provider: targetProviderConfig.provider,
      lastMoved: new Date(),
    });
  }

  async getFileInfo(key: string): Promise<FileRegistryEntry | undefined> {
    return this.fileRegistry.get(key);
  }

  async runAutoTiering(): Promise<void> {
    if (!this.config.autoTier) return;

    for (const [key, entry] of this.fileRegistry.getAll().entries()) {
      const ageInDays = (Date.now() - entry.lastAccessed.getTime()) / (1000 * 60 * 60 * 24);
      
      for (const tier of this.config.tiers) {
        if (tier.maxAge && ageInDays > tier.maxAge && entry.currentTier !== tier.name) {
          try {
            await this.moveToTier(key, tier.name);
            console.log(`Moved ${key} from ${entry.currentTier} to ${tier.name}`);
          } catch (error) {
            console.error(`Failed to move ${key} to ${tier.name}:`, error);
          }
          break;
        }
      }
    }
  }

  async cleanupOrphaned(maxAgeDays: number = 30): Promise<void> {
    if (!this.config.cleanupEnabled) return;

    const cutoffDate = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
    
    for (const [key, entry] of this.fileRegistry.getAll().entries()) {
      if (entry.lastAccessed < cutoffDate && entry.currentTier === 'hot') {
        await this.moveToTier(key, 'cold');
      }
    }
  }

  getStats(): PoolStats {
    const stats: PoolStats = {
      totalFiles: this.fileRegistry.size(),
      byTier: { hot: 0, warm: 0, cold: 0, transform: 0 },
      byProvider: {},
      totalSize: 0,
    };

    for (const entry of this.fileRegistry.getAll().values()) {
      stats.byTier[entry.currentTier]++;
      stats.byProvider[entry.provider] = (stats.byProvider[entry.provider] || 0) + 1;
      stats.totalSize += entry.size;
    }

    return stats;
  }
}
