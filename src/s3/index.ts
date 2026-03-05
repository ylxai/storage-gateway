/**
 * S3-Compatible API Module
 * Exports for S3 API layer
 */

export { S3Handler, S3HandlerConfig } from './handler';
export { authenticateRequest, verifySignature, calculateSignature, parseAuthorizationHeader } from './auth';
export { listBucketsXml, listObjectsXml, listObjectsV2Xml, copyObjectXml, deleteObjectsXml, errorXml } from './xml';
export * from './types';
