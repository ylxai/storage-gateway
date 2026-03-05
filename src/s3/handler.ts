/**
 * S3-Compatible API Handler
 * Handles S3 requests and integrates with StorageGateway
 */

import { StorageGateway } from '../gateway';
import { FileRegistry, StoragePool } from '../pool';
import { authenticateRequest } from './auth';
import { listBucketsXml, listObjectsXml, listObjectsV2Xml, copyObjectXml, deleteObjectsXml, errorXml, escapeXml, element } from './xml';
import { getContentType, categorizeFile, S3BucketConfig, S3Object, S3Bucket } from './types';

export interface S3HandlerConfig {
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
  };
  region: string;
  buckets: S3BucketConfig[];
  publicAccess?: boolean; // Allow unauthenticated access for read operations
}

export class S3Handler {
  private gateway: StorageGateway;
  private config: S3HandlerConfig;
  private fileRegistry: FileRegistry;
  private bucketMap: Map<string, S3BucketConfig>;

  constructor(gateway: StorageGateway, config: S3HandlerConfig, fileRegistry: FileRegistry) {
    this.gateway = gateway;
    this.config = config;
    this.fileRegistry = fileRegistry;
    this.bucketMap = new Map(config.buckets.map((b) => [b.name, b]));
  }

  /**
   * Handle incoming S3 request
   */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method;

    // Parse path to extract bucket and key
    // S3 supports both path-style (/bucket/key) and virtual-hosted-style (bucket.host/key)
    const { bucket, key } = this.parsePath(url);

    // Authenticate request
    const authResult = await authenticateRequest(request, this.config.credentials, this.config.publicAccess);
    if (!authResult.authorized) {
      return this.errorResponse(403, 'AccessDenied', authResult.error || 'Access Denied');
    }

    try {
      // Service-level operations (no bucket)
      if (!bucket) {
        return await this.handleServiceOperation(request, method);
      }

      // Bucket-level operations
      if (!key || key === '') {
        return await this.handleBucketOperation(request, method, bucket, url);
      }

      // Object-level operations
      return await this.handleObjectOperation(request, method, bucket, key, url);
    } catch (err: any) {
      console.error('S3 Handler Error:', err);
      return this.errorResponse(500, 'InternalError', err.message || 'Internal Server Error');
    }
  }

  /**
   * Parse S3 path to extract bucket and key
   */
  private parsePath(url: URL): { bucket: string | null; key: string | null } {
    const host = url.hostname;
    const path = url.pathname;

    // Check for virtual-hosted-style (bucket.s3.domain.com/key)
    const hostParts = host.split('.');
    if (hostParts.length > 1 && !host.startsWith('s3.') && !host.startsWith('localhost') && !host.match(/^\d+\.\d+\.\d+\.\d+$/)) {
      const bucket = hostParts[0];
      const key = path.slice(1); // Remove leading /
      return { bucket, key: key || null };
    }

    // Path-style (/bucket/key)
    const pathParts = path.split('/').filter(Boolean);
    if (pathParts.length === 0) {
      return { bucket: null, key: null };
    }

    const bucket = pathParts[0];
    const key = pathParts.slice(1).join('/') || null;
    return { bucket, key };
  }

  /**
   * Handle service-level operations (ListBuckets)
   */
  private async handleServiceOperation(request: Request, method: string): Promise<Response> {
    if (method === 'GET') {
      return await this.listBuckets();
    }
    return this.errorResponse(405, 'MethodNotAllowed', 'The specified method is not allowed');
  }

  /**
   * Handle bucket-level operations
   */
  private async handleBucketOperation(request: Request, method: string, bucket: string, url: URL): Promise<Response> {
    // Check if bucket exists in config
    const bucketConfig = this.bucketMap.get(bucket);
    if (!bucketConfig) {
      return this.errorResponse(404, 'NoSuchBucket', 'The specified bucket does not exist');
    }

    const queryParams = url.searchParams;

    switch (method) {
      case 'GET':
        // ListObjects or ListObjectsV2
        if (queryParams.has('list-type') && queryParams.get('list-type') === '2') {
          return await this.listObjectsV2(bucket, bucketConfig, url);
        }
        return await this.listObjects(bucket, bucketConfig, url);

      case 'PUT':
        // CreateBucket - just return success (virtual bucket)
        return new Response(null, { status: 200, headers: { 'Content-Type': 'application/xml' } });

      case 'DELETE':
        // DeleteBucket - not supported for virtual buckets
        return this.errorResponse(405, 'MethodNotAllowed', 'Bucket deletion not supported');

      case 'HEAD':
        // HeadBucket
        return new Response(null, { status: 200 });

      default:
        return this.errorResponse(405, 'MethodNotAllowed', 'The specified method is not allowed');
    }
  }

  /**
   * Handle object-level operations
   */
  private async handleObjectOperation(request: Request, method: string, bucket: string, key: string, url: URL): Promise<Response> {
    const bucketConfig = this.bucketMap.get(bucket);
    if (!bucketConfig) {
      return this.errorResponse(404, 'NoSuchBucket', 'The specified bucket does not exist');
    }

    const queryParams = url.searchParams;
    const uploadId = queryParams.get('uploadId');

    // Multipart upload operations
    if (uploadId) {
      return await this.handleMultipartOperation(request, method, bucket, key, uploadId, queryParams);
    }

    switch (method) {
      case 'GET':
        return await this.getObject(bucket, bucketConfig, key, url);

      case 'PUT':
        // Check for copy operation
        const copySource = request.headers.get('x-amz-copy-source');
        if (copySource) {
          return await this.copyObject(bucket, bucketConfig, key, copySource);
        }
        return await this.putObject(bucket, bucketConfig, key, request);

      case 'DELETE':
        return await this.deleteObject(bucket, bucketConfig, key);

      case 'HEAD':
        return await this.headObject(bucket, bucketConfig, key);

      case 'POST':
        // Multi-object delete or initiate multipart upload
        if (queryParams.has('delete')) {
          const body = await request.text();
          return await this.deleteObjects(bucket, bucketConfig, body);
        }
        return this.errorResponse(405, 'MethodNotAllowed', 'POST not supported for this operation');

      default:
        return this.errorResponse(405, 'MethodNotAllowed', 'The specified method is not allowed');
    }
  }

  /**
   * Handle multipart upload operations (basic support)
   */
  private async handleMultipartOperation(request: Request, method: string, bucket: string, key: string, uploadId: string, queryParams: URLSearchParams): Promise<Response> {
    // Basic multipart support - for now, just return errors
    // Full implementation would require tracking upload parts
    return this.errorResponse(501, 'NotImplemented', 'Multipart upload is not fully implemented yet');
  }

  /**
   * List all buckets
   */
  private async listBuckets(): Promise<Response> {
    const buckets: S3Bucket[] = this.config.buckets.map((b) => ({
      name: b.name,
      creationDate: new Date('2024-01-01T00:00:00Z'),
    }));

    const xml = listBucketsXml(buckets, 'storage-gateway', 'Storage Gateway');
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml',
      },
    });
  }

  /**
   * List objects (v1)
   */
  private async listObjects(bucket: string, bucketConfig: S3BucketConfig, url: URL): Promise<Response> {
    const queryParams = url.searchParams;
    const prefix = queryParams.get('prefix') || '';
    const delimiter = queryParams.get('delimiter') || undefined;
    const maxKeys = parseInt(queryParams.get('max-keys') || '1000', 10);
    const marker = queryParams.get('marker') || undefined;

    // Get files from registry
    const files = await this.listFiles(bucketConfig, prefix, delimiter, marker, maxKeys);

    const xml = listObjectsXml(bucket, prefix, delimiter, maxKeys, files.isTruncated, files.contents, files.commonPrefixes, marker, files.nextMarker);

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml',
      },
    });
  }

  /**
   * List objects (v2)
   */
  private async listObjectsV2(bucket: string, bucketConfig: S3BucketConfig, url: URL): Promise<Response> {
    const queryParams = url.searchParams;
    const prefix = queryParams.get('prefix') || '';
    const delimiter = queryParams.get('delimiter') || undefined;
    const maxKeys = parseInt(queryParams.get('max-keys') || '1000', 10);
    const continuationToken = queryParams.get('continuation-token') || undefined;
    const startAfter = queryParams.get('start-after') || undefined;

    // Get files from registry
    const files = await this.listFiles(bucketConfig, prefix, delimiter, continuationToken || startAfter, maxKeys);

    const xml = listObjectsV2Xml(
      bucket,
      prefix,
      delimiter,
      maxKeys,
      files.isTruncated,
      files.contents.length,
      files.contents,
      files.commonPrefixes,
      continuationToken,
      files.nextMarker,
      startAfter
    );

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml',
      },
    });
  }

  /**
   * List files from registry
   */
  private async listFiles(
    bucketConfig: S3BucketConfig,
    prefix: string,
    delimiter?: string,
    marker?: string,
    maxKeys: number = 1000
  ): Promise<{
    contents: S3Object[];
    commonPrefixes: string[];
    isTruncated: boolean;
    nextMarker?: string;
  }> {
    const contents: S3Object[] = [];
    const commonPrefixes: string[] = [];
    const prefixSet = new Set<string>();

    // Get all files from registry for this provider
    const allFiles = this.fileRegistry.getAll();
    const bucketPrefix = bucketConfig.prefix || '';

    let count = 0;
    let started = !marker; // If no marker, start from beginning

    for (const [key, entry] of allFiles) {
      // Filter by provider/bucket
      if (entry.provider !== bucketConfig.provider) continue;

      // Apply bucket prefix if configured
      const fullKey = bucketPrefix ? `${bucketPrefix}/${key}` : key;

      // Apply prefix filter
      if (prefix && !fullKey.startsWith(prefix)) continue;

      // Apply marker
      if (!started) {
        if (fullKey === marker) {
          started = true;
        }
        continue;
      }

      // Handle delimiter (folder simulation)
      if (delimiter) {
        const afterPrefix = prefix ? fullKey.slice(prefix.length) : fullKey;
        const delimiterIndex = afterPrefix.indexOf(delimiter);

        if (delimiterIndex >= 0) {
          // It's a "folder"
          const commonPrefix = (prefix || '') + afterPrefix.slice(0, delimiterIndex + 1);
          if (!prefixSet.has(commonPrefix)) {
            prefixSet.add(commonPrefix);
            commonPrefixes.push(commonPrefix);
          }
          continue;
        }
      }

      // Add to results
      contents.push({
        key: fullKey,
        lastModified: new Date(entry.uploadedAt || Date.now()),
        etag: this.generateEtag(key),
        size: entry.size,
        storageClass: 'STANDARD',
      });

      count++;
      if (count >= maxKeys) break;
    }

    const isTruncated = count >= maxKeys;
    const nextMarker = isTruncated && contents.length > 0 ? contents[contents.length - 1].key : undefined;

    return {
      contents,
      commonPrefixes,
      isTruncated,
      nextMarker,
    };
  }

  /**
   * Get object
   */
  private async getObject(bucket: string, bucketConfig: S3BucketConfig, key: string, url: URL): Promise<Response> {
    // Remove bucket prefix if configured
    const storageKey = bucketConfig.prefix ? key.replace(`${bucketConfig.prefix}/`, '') : key;

    try {
      const data = await this.gateway.download(storageKey, bucketConfig.provider);

      const contentType = getContentType(key);
      const etag = this.generateEtag(storageKey);
      const lastModified = new Date();

      // Check for range request
      const rangeHeader = url.searchParams.get('Range') || '';
      if (rangeHeader) {
        // TODO: Implement range requests
      }

      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(data.byteLength),
          'ETag': `"${etag}"`,
          'Last-Modified': lastModified.toUTCString(),
          'x-amz-request-id': crypto.randomUUID(),
        },
      });
    } catch (err: any) {
      return this.errorResponse(404, 'NoSuchKey', 'The specified key does not exist');
    }
  }

  /**
   * Put object
   */
  private async putObject(bucket: string, bucketConfig: S3BucketConfig, key: string, request: Request): Promise<Response> {
    const body = await request.arrayBuffer();
    const contentType = request.headers.get('Content-Type') || getContentType(key);

    // Remove bucket prefix if configured
    const storageKey = bucketConfig.prefix ? key.replace(`${bucketConfig.prefix}/`, '') : key;

    try {
      // Use specific provider from bucket config
      const provider = this.gateway.getProvider(bucketConfig.provider);
      if (!provider) {
        throw new Error(`Provider ${bucketConfig.provider} not found`);
      }

      const result = await this.gateway.uploadToProvider(storageKey, body, contentType, bucketConfig.provider);

      // Register file
      this.fileRegistry.register(storageKey, {
        size: body.byteLength,
        provider: bucketConfig.provider,
        contentType,
        uploadedAt: Date.now(),
      });

      const etag = result.etag || this.generateEtag(storageKey);

      return new Response(null, {
        status: 200,
        headers: {
          'ETag': `"${etag}"`,
          'x-amz-request-id': crypto.randomUUID(),
        },
      });
    } catch (err: any) {
      return this.errorResponse(500, 'InternalError', err.message || 'Failed to upload object');
    }
  }

  /**
   * Delete object
   */
  private async deleteObject(bucket: string, bucketConfig: S3BucketConfig, key: string): Promise<Response> {
    const storageKey = bucketConfig.prefix ? key.replace(`${bucketConfig.prefix}/`, '') : key;

    try {
      await this.gateway.delete(storageKey);
      this.fileRegistry.remove(storageKey);

      return new Response(null, {
        status: 204,
        headers: {
          'x-amz-request-id': crypto.randomUUID(),
        },
      });
    } catch (err: any) {
      return this.errorResponse(500, 'InternalError', err.message || 'Failed to delete object');
    }
  }

  /**
   * Delete multiple objects
   */
  private async deleteObjects(bucket: string, bucketConfig: S3BucketConfig, requestBody: string): Promise<Response> {
    // Parse delete request XML
    const keyMatches = requestBody.match(/<Key>([^<]+)<\/Key>/g) || [];
    const keys = keyMatches.map((m) => {
      const keyMatch = m.match(/<Key>([^<]+)<\/Key>/);
      return keyMatch ? keyMatch[1] : '';
    });

    const deleted: Array<{ key: string }> = [];
    const errors: Array<{ key: string; code: string; message: string }> = [];

    for (const key of keys) {
      if (!key) continue;

      const storageKey = bucketConfig.prefix ? key.replace(`${bucketConfig.prefix}/`, '') : key;

      try {
        await this.gateway.delete(storageKey);
        this.fileRegistry.remove(storageKey);
        deleted.push({ key });
      } catch (err: any) {
        errors.push({
          key,
          code: 'InternalError',
          message: err.message || 'Failed to delete object',
        });
      }
    }

    const xml = deleteObjectsXml(deleted, errors);
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml',
      },
    });
  }

  /**
   * Head object (get metadata only)
   */
  private async headObject(bucket: string, bucketConfig: S3BucketConfig, key: string): Promise<Response> {
    const storageKey = bucketConfig.prefix ? key.replace(`${bucketConfig.prefix}/`, '') : key;

    try {
      const entry = this.fileRegistry.get(storageKey);
      if (!entry) {
        return this.errorResponse(404, 'NoSuchKey', 'The specified key does not exist');
      }

      const etag = this.generateEtag(storageKey);
      const contentType = entry.contentType || getContentType(key);
      const lastModified = entry.uploadedAt ? new Date(entry.uploadedAt) : new Date();

      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(entry.size),
          'ETag': `"${etag}"`,
          'Last-Modified': lastModified.toUTCString(),
        },
      });
    } catch (err: any) {
      return this.errorResponse(404, 'NoSuchKey', 'The specified key does not exist');
    }
  }

  /**
   * Copy object
   */
  private async copyObject(bucket: string, bucketConfig: S3BucketConfig, destKey: string, copySource: string): Promise<Response> {
    // Parse copy source (format: /bucket/key or bucket/key)
    const sourcePath = copySource.startsWith('/') ? copySource.slice(1) : copySource;
    const [sourceBucket, ...sourceKeyParts] = sourcePath.split('/');
    const sourceKey = sourceKeyParts.join('/');

    if (!sourceBucket || !sourceKey) {
      return this.errorResponse(400, 'InvalidRequest', 'Invalid copy source');
    }

    // Get source bucket config
    const sourceBucketConfig = this.bucketMap.get(sourceBucket);
    if (!sourceBucketConfig) {
      return this.errorResponse(404, 'NoSuchBucket', 'Source bucket does not exist');
    }

    const sourceStorageKey = sourceBucketConfig.prefix ? sourceKey.replace(`${sourceBucketConfig.prefix}/`, '') : sourceKey;
    const destStorageKey = bucketConfig.prefix ? destKey.replace(`${bucketConfig.prefix}/`, '') : destKey;

    try {
      // Download from source
      const data = await this.gateway.download(sourceStorageKey, sourceBucketConfig.provider);

      // Upload to destination
      const contentType = getContentType(destKey);
      await this.gateway.uploadToProvider(destStorageKey, data, contentType, bucketConfig.provider);

      // Register file
      this.fileRegistry.register(destStorageKey, {
        size: data.byteLength,
        provider: bucketConfig.provider,
        contentType,
        uploadedAt: Date.now(),
      });

      const etag = this.generateEtag(destStorageKey);
      const xml = copyObjectXml(etag, new Date());

      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml',
          'ETag': `"${etag}"`,
        },
      });
    } catch (err: any) {
      return this.errorResponse(500, 'InternalError', err.message || 'Failed to copy object');
    }
  }

  /**
   * Generate ETag (simple hash of key)
   */
  private generateEtag(key: string): string {
    // Simple hash for demo - in production, use actual MD5
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      const char = key.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(16).padStart(32, '0');
  }

  /**
   * Create error response
   */
  private errorResponse(status: number, code: string, message: string): Response {
    const xml = errorXml(code, message);
    return new Response(xml, {
      status,
      headers: {
        'Content-Type': 'application/xml',
      },
    });
  }
}
