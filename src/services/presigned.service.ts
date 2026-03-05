/**
 * Presigned URL Service
 * Generate presigned URLs for direct upload to storage providers
 */

import { Env, Provider, Account } from '../types';
import { CloudinaryProvider } from '../providers/cloudinary';
import { R2Provider } from '../providers/r2';
import { SufyProvider } from '../providers/sufy';

export interface PresignedUrlRequest {
  filename: string;
  contentType: string;
  size: number;
  vendorId?: string;
  folder?: string;
  provider?: Provider;
}

export interface PresignedUrlResponse {
  uploadUrl: string;
  fileId: string;
  key: string;
  provider: Provider;
  accountId: string;
  expiresIn: number;
  fields?: Record<string, string>;
}

/**
 * Generate presigned URL for Cloudinary
 */
export async function generateCloudinaryPresignedUrl(
  account: Account,
  request: PresignedUrlRequest
): Promise<PresignedUrlResponse> {
  const provider = new CloudinaryProvider(account.credentials as any);
  const timestamp = Math.floor(Date.now() / 1000);
  const key = request.folder ? `${request.folder}/${request.filename}` : request.filename;
  
  // Generate signature for Cloudinary upload
  const params = {
    timestamp: timestamp.toString(),
    folder: request.folder || '',
    public_id: key.replace(/\.[^/.]+$/, ''), // Remove extension
  };

  const signature = await provider.generateSignature(params);
  const creds = account.credentials as any;

  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${creds.cloudName}/image/upload`,
    fileId: `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    key,
    provider: 'cloudinary',
    accountId: account.id,
    expiresIn: 3600,
    fields: {
      api_key: creds.apiKey,
      timestamp: params.timestamp,
      signature,
      folder: params.folder,
      public_id: params.public_id,
    },
  };
}

/**
 * Generate presigned URL for R2
 */
export async function generateR2PresignedUrl(
  account: Account,
  request: PresignedUrlRequest,
  env: Env
): Promise<PresignedUrlResponse> {
  const creds = account.credentials as any;
  const key = request.folder ? `${request.folder}/${request.filename}` : request.filename;
  
  // R2 presigned URL using AWS Signature V4
  const expiresIn = 3600;
  const url = await generateR2SignedUrl(
    creds.accountId,
    creds.bucketName,
    key,
    creds.accessKeyId,
    creds.secretAccessKey,
    expiresIn,
    request.contentType
  );

  return {
    uploadUrl: url,
    fileId: `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    key,
    provider: 'r2',
    accountId: account.id,
    expiresIn,
  };
}

/**
 * Generate presigned download URL for R2
 */
export async function generateR2PresignedDownloadUrl(
  account: Account,
  key: string,
  expiresIn: number = 3600
): Promise<string> {
  const creds = account.credentials as any;
  
  return await generateR2SignedDownloadUrl(
    creds.accountId,
    creds.bucketName,
    key,
    creds.accessKeyId,
    creds.secretAccessKey,
    expiresIn
  );
}

/**
 * Generate presigned download URL for Sufy
 */
export async function generateSufyPresignedDownloadUrl(
  account: Account,
  key: string,
  expiresIn: number = 3600
): Promise<string> {
  const creds = account.credentials as any;
  
  return await generateS3SignedDownloadUrl(
    creds.region,
    creds.bucketName,
    key,
    creds.accessKeyId,
    creds.secretAccessKey,
    expiresIn
  );
}

/**
 * Generate presigned URL for Sufy
 */
export async function generateSufyPresignedUrl(
  account: Account,
  request: PresignedUrlRequest
): Promise<PresignedUrlResponse> {
  const creds = account.credentials as any;
  const key = request.folder ? `${request.folder}/${request.filename}` : request.filename;
  
  // Sufy presigned URL (S3-compatible)
  const expiresIn = 3600;
  const url = await generateS3SignedUrl(
    creds.region,
    creds.bucketName,
    key,
    creds.accessKeyId,
    creds.secretAccessKey,
    expiresIn,
    request.contentType
  );

  return {
    uploadUrl: url,
    fileId: `file_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    key,
    provider: 'sufy',
    accountId: account.id,
    expiresIn,
  };
}

/**
 * Generate AWS Signature V4 presigned URL for R2
 */
async function generateR2SignedUrl(
  accountId: string,
  bucket: string,
  key: string,
  accessKeyId: string,
  secretAccessKey: string,
  expiresIn: number,
  contentType: string
): Promise<string> {
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  
  return generateS3SignedUrl(region, bucket, key, accessKeyId, secretAccessKey, expiresIn, contentType, endpoint, 'PUT');
}

/**
 * Generate AWS Signature V4 presigned download URL for R2
 */
async function generateR2SignedDownloadUrl(
  accountId: string,
  bucket: string,
  key: string,
  accessKeyId: string,
  secretAccessKey: string,
  expiresIn: number
): Promise<string> {
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  
  return generateS3SignedUrl(region, bucket, key, accessKeyId, secretAccessKey, expiresIn, '', endpoint, 'GET');
}

/**
 * Generate S3 presigned download URL
 */
async function generateS3SignedDownloadUrl(
  region: string,
  bucket: string,
  key: string,
  accessKeyId: string,
  secretAccessKey: string,
  expiresIn: number,
  endpoint?: string
): Promise<string> {
  return generateS3SignedUrl(region, bucket, key, accessKeyId, secretAccessKey, expiresIn, '', endpoint, 'GET');
}

/**
 * Generate AWS Signature V4 presigned URL (S3-compatible)
 */
async function generateS3SignedUrl(
  region: string,
  bucket: string,
  key: string,
  accessKeyId: string,
  secretAccessKey: string,
  expiresIn: number,
  contentType: string,
  endpoint?: string,
  method: string = 'PUT'
): Promise<string> {
  const host = endpoint ? new URL(endpoint).host : `${bucket}.s3.${region}.amazonaws.com`;
  const date = new Date();
  const dateStamp = date.toISOString().slice(0, 10).replace(/-/g, '');
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const canonicalRequest = [
    method,
    `/${key}`,
    `X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=${encodeURIComponent(accessKeyId + '/' + credentialScope)}&X-Amz-Date=${amzDate}&X-Amz-Expires=${expiresIn}&X-Amz-SignedHeaders=host`,
    `host:${host}`,
    '',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256(canonicalRequest),
  ].join('\n');

  const signature = await getSignatureKey(secretAccessKey, dateStamp, region, 's3', stringToSign);
  
  const url = `${endpoint || `https://${host}`}/${key}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=${encodeURIComponent(accessKeyId + '/' + credentialScope)}&X-Amz-Date=${amzDate}&X-Amz-Expires=${expiresIn}&X-Amz-SignedHeaders=host&X-Amz-Signature=${signature}`;
  
  return url;
}

async function sha256(message: string): Promise<string> {
  const msgBuffer = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(key: ArrayBuffer, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
}

async function getSignatureKey(
  key: string,
  dateStamp: string,
  region: string,
  service: string,
  stringToSign: string
): Promise<string> {
  const kDate = await hmac(new TextEncoder().encode('AWS4' + key), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  const kSigning = await hmac(kService, 'aws4_request');
  const signature = await hmac(kSigning, stringToSign);
  
  return Array.from(new Uint8Array(signature))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}
