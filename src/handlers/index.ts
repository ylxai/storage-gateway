/**
 * Handlers Index
 * Centralized export for all endpoint handlers
 */

export { handleAccounts } from './account.handler';
export { handleApiKeys } from './apikey.handler';
export { handleStats, handleSettings, handleTestConnection } from './admin.handler';
export { handleBatchUpload, handleQueueStatus } from './batch.handler';
export { handleUpload, handleFile, handleFileDelete, handleDownloadOriginal } from './file.handler';
export {
  handleMultipartInit,
  handleMultipartStatus,
  handleMultipartUploadPart,
  handleMultipartComplete,
  handleMultipartAbort,
} from './multipart.handler';
export { handleRules } from './routing.handler';
export { handlePresignedUrl, handleConfirmUpload, handleBatchPresignedUrl, handleBatchConfirmUpload } from './presigned.handler';
export { handleCachedFile, handleCachedFileDelete, handleCacheInvalidate, handleCacheStats } from './cache.handler';
export { handlePresignedDownload, handleBatchPresignedDownload } from './download.handler';
export { handleRoot, handleTransform, handleAlbums } from './general.handler';
