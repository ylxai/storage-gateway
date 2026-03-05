/**
 * Storage Gateway Configuration
 * Supports both Cloudflare Workers bindings and environment variables
 */

export interface ProviderConfig {
  name: 'r2' | 'sufy' | 'cloudinary';
  enabled: boolean;
  priority: number;
  config: R2Config | SufyConfig | CloudinaryConfig;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl?: string;
}

export interface SufyConfig {
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  region: string;
  spaceId: string;
  publicUrl?: string;
}

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder?: string;
}

export interface GatewayConfig {
  providers: ProviderConfig[];
  defaultProvider: 'r2' | 'sufy' | 'cloudinary';
  cache: {
    enabled: boolean;
    ttl: number;
    provider: 'kv' | 'memory';
  };
  failover: {
    enabled: boolean;
    maxRetries: number;
    retryDelay: number;
  };
  routing: {
    image: 'cloudinary' | 'r2' | 'sufy';
    video: 'cloudinary' | 'r2' | 'sufy';
    document: 'r2' | 'sufy' | 'cloudinary';
    archive: 'sufy' | 'r2';
    other?: 'r2' | 'sufy' | 'cloudinary';
  };
}

/**
 * Helper to get env value with fallback
 */
function getEnvValue(env: Record<string, string | undefined>, key: string, fallback: string = ''): string {
  return env[key] || fallback;
}

/**
 * Create gateway config from environment bindings
 * This is the recommended way to create config in Cloudflare Workers
 */
export function createConfig(env: Record<string, string | undefined>): GatewayConfig {
  const R2_ACCOUNT_ID = getEnvValue(env, 'R2_ACCOUNT_ID');
  const R2_ACCESS_KEY_ID = getEnvValue(env, 'R2_ACCESS_KEY_ID');
  const R2_SECRET_ACCESS_KEY = getEnvValue(env, 'R2_SECRET_ACCESS_KEY');
  const R2_BUCKET_NAME = getEnvValue(env, 'R2_BUCKET_NAME');
  const R2_PUBLIC_URL = getEnvValue(env, 'R2_PUBLIC_URL');

  const SUFY_ACCESS_KEY_ID = getEnvValue(env, 'SUFY_ACCESS_KEY_ID');
  const SUFY_SECRET_ACCESS_KEY = getEnvValue(env, 'SUFY_SECRET_ACCESS_KEY');
  const SUFY_BUCKET_NAME = getEnvValue(env, 'SUFY_BUCKET_NAME');
  const SUFY_REGION = getEnvValue(env, 'SUFY_REGION', 'sgp1');
  const SUFY_SPACE_ID = getEnvValue(env, 'SUFY_SPACE_ID');
  const SUFY_PUBLIC_URL = getEnvValue(env, 'SUFY_PUBLIC_URL');

  const CLOUDINARY_CLOUD_NAME = getEnvValue(env, 'CLOUDINARY_CLOUD_NAME');
  const CLOUDINARY_API_KEY = getEnvValue(env, 'CLOUDINARY_API_KEY');
  const CLOUDINARY_API_SECRET = getEnvValue(env, 'CLOUDINARY_API_SECRET');
  const CLOUDINARY_FOLDER = getEnvValue(env, 'CLOUDINARY_FOLDER');

  return {
    providers: [
      {
        name: 'r2',
        enabled: !!R2_ACCOUNT_ID && !!R2_ACCESS_KEY_ID,
        priority: 1,
        config: {
          accountId: R2_ACCOUNT_ID,
          accessKeyId: R2_ACCESS_KEY_ID,
          secretAccessKey: R2_SECRET_ACCESS_KEY,
          bucketName: R2_BUCKET_NAME,
          publicUrl: R2_PUBLIC_URL || undefined,
        },
      },
      {
        name: 'sufy',
        enabled: !!SUFY_ACCESS_KEY_ID && !!SUFY_BUCKET_NAME,
        priority: 2,
        config: {
          accessKeyId: SUFY_ACCESS_KEY_ID,
          secretAccessKey: SUFY_SECRET_ACCESS_KEY,
          bucketName: SUFY_BUCKET_NAME,
          region: SUFY_REGION,
          spaceId: SUFY_SPACE_ID,
          publicUrl: SUFY_PUBLIC_URL || undefined,
        },
      },
      {
        name: 'cloudinary',
        enabled: !!CLOUDINARY_CLOUD_NAME && !!CLOUDINARY_API_KEY,
        priority: 3,
        config: {
          cloudName: CLOUDINARY_CLOUD_NAME,
          apiKey: CLOUDINARY_API_KEY,
          apiSecret: CLOUDINARY_API_SECRET,
          folder: CLOUDINARY_FOLDER || undefined,
        },
      },
    ],
    defaultProvider: 'r2',
    cache: {
      enabled: true,
      ttl: 3600,
      provider: 'kv',
    },
    failover: {
      enabled: true,
      maxRetries: 3,
      retryDelay: 1000,
    },
    routing: {
      image: 'cloudinary',
      video: 'cloudinary',
      document: 'r2',
      archive: 'sufy',
      other: 'r2',
    },
  };
}

// Default config for development/testing (empty env)
export const config: GatewayConfig = createConfig({});
