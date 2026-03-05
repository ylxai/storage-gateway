/**
 * S3 XML Utilities
 * Generate XML responses for S3-compatible API
 */

/**
 * Escape XML special characters
 */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Format date for S3 responses (ISO 8601)
 */
export function formatS3Date(date: Date): string {
  return date.toISOString();
}

/**
 * Simple XML builder
 */
export function buildXml(rootTag: string, content: string, xmlns: string = 'http://s3.amazonaws.com/doc/2006-03-01/'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<${rootTag} xmlns="${xmlns}">${content}</${rootTag}>`;
}

/**
 * Build XML element
 */
export function element(tag: string, content: string | number | boolean | null | undefined): string {
  if (content === null || content === undefined) {
    return `<${tag}/>`;
  }
  return `<${tag}>${escapeXml(String(content))}</${tag}>`;
}

/**
 * Generate ListBuckets response
 */
export function listBucketsXml(buckets: Array<{ name: string; creationDate: Date }>, ownerId: string, ownerName: string): string {
  const bucketElements = buckets
    .map(
      (bucket) => `<Bucket>
      ${element('Name', bucket.name)}
      ${element('CreationDate', formatS3Date(bucket.creationDate))}
    </Bucket>`
    )
    .join('\n    ');

  return buildXml(
    'ListAllMyBucketsResult',
    `
    <Owner>
      ${element('ID', ownerId)}
      ${element('DisplayName', ownerName)}
    </Owner>
    <Buckets>
      ${bucketElements}
    </Buckets>`
  );
}

/**
 * Generate ListObjects (v1) response
 */
export function listObjectsXml(
  bucketName: string,
  prefix: string,
  delimiter: string | undefined,
  maxKeys: number,
  isTruncated: boolean,
  contents: Array<{ key: string; lastModified: Date; etag: string; size: number; storageClass: string }>,
  commonPrefixes: string[],
  marker?: string,
  nextMarker?: string
): string {
  const contentElements = contents
    .map(
      (obj) => `<Contents>
      ${element('Key', obj.key)}
      ${element('LastModified', formatS3Date(obj.lastModified))}
      ${element('ETag', `"${obj.etag}"`)}
      ${element('Size', obj.size)}
      ${element('StorageClass', obj.storageClass)}
    </Contents>`
    )
    .join('\n    ');

  const prefixElements = commonPrefixes.map((pfx) => `<CommonPrefixes>${element('Prefix', pfx)}</CommonPrefixes>`).join('\n    ');

  return buildXml(
    'ListBucketResult',
    `
    ${element('Name', bucketName)}
    ${element('Prefix', prefix)}
    ${delimiter ? element('Delimiter', delimiter) : ''}
    ${marker ? element('Marker', marker) : ''}
    ${element('MaxKeys', maxKeys)}
    ${element('IsTruncated', isTruncated)}
    ${nextMarker ? element('NextMarker', nextMarker) : ''}
    ${contentElements}
    ${prefixElements}`
  );
}

/**
 * Generate ListObjectsV2 response
 */
export function listObjectsV2Xml(
  bucketName: string,
  prefix: string,
  delimiter: string | undefined,
  maxKeys: number,
  isTruncated: boolean,
  keyCount: number,
  contents: Array<{ key: string; lastModified: Date; etag: string; size: number; storageClass: string }>,
  commonPrefixes: string[],
  continuationToken?: string,
  nextContinuationToken?: string,
  startAfter?: string
): string {
  const contentElements = contents
    .map(
      (obj) => `<Contents>
      ${element('Key', obj.key)}
      ${element('LastModified', formatS3Date(obj.lastModified))}
      ${element('ETag', `"${obj.etag}"`)}
      ${element('Size', obj.size)}
      ${element('StorageClass', obj.storageClass)}
    </Contents>`
    )
    .join('\n    ');

  const prefixElements = commonPrefixes.map((pfx) => `<CommonPrefixes>${element('Prefix', pfx)}</CommonPrefixes>`).join('\n    ');

  return buildXml(
    'ListBucketResult',
    `
    ${element('Name', bucketName)}
    ${element('Prefix', prefix)}
    ${delimiter ? element('Delimiter', delimiter) : ''}
    ${element('KeyCount', keyCount)}
    ${element('MaxKeys', maxKeys)}
    ${element('IsTruncated', isTruncated)}
    ${continuationToken ? element('ContinuationToken', continuationToken) : ''}
    ${nextContinuationToken ? element('NextContinuationToken', nextContinuationToken) : ''}
    ${startAfter ? element('StartAfter', startAfter) : ''}
    ${contentElements}
    ${prefixElements}`
  );
}

/**
 * Generate CopyObject response
 */
export function copyObjectXml(etag: string, lastModified: Date): string {
  return buildXml(
    'CopyObjectResult',
    `
    ${element('LastModified', formatS3Date(lastModified))}
    ${element('ETag', `"${etag}"`)}`
  );
}

/**
 * Generate DeleteObjects (multi-delete) response
 */
export function deleteObjectsXml(deleted: Array<{ key: string }>, errors: Array<{ key: string; code: string; message: string }> = []): string {
  const deletedElements = deleted.map((d) => `<Deleted>${element('Key', d.key)}</Deleted>`).join('\n    ');

  const errorElements = errors
    .map(
      (e) => `<Error>
      ${element('Key', e.key)}
      ${element('Code', e.code)}
      ${element('Message', e.message)}
    </Error>`
    )
    .join('\n    ');

  return buildXml(
    'DeleteResult',
    `
    ${deletedElements}
    ${errorElements}`
  );
}

/**
 * Generate error response
 */
export function errorXml(code: string, message: string, resource?: string, requestId?: string): string {
  return buildXml(
    'Error',
    `
    ${element('Code', code)}
    ${element('Message', message)}
    ${resource ? element('Resource', resource) : ''}
    ${element('RequestId', requestId || 'unknown')}
  </Error>`,
    '' // No namespace for errors
  );
}

/**
 * Generate InitiateMultipartUpload response
 */
export function initiateMultipartUploadXml(bucket: string, key: string, uploadId: string): string {
  return buildXml(
    'InitiateMultipartUploadResult',
    `
    ${element('Bucket', bucket)}
    ${element('Key', key)}
    ${element('UploadId', uploadId)}`
  );
}

/**
 * Generate CompleteMultipartUpload response
 */
export function completeMultipartUploadXml(location: string, bucket: string, key: string, etag: string): string {
  return buildXml(
    'CompleteMultipartUploadResult',
    `
    ${element('Location', location)}
    ${element('Bucket', bucket)}
    ${element('Key', key)}
    ${element('ETag', `"${etag}"`)}`
  );
}
