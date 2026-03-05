/**
 * Application Constants
 */

// File upload limits
export const MAX_FILE_SIZE = 150 * 1024 * 1024; // 150MB

// Rate limiting
export const DEFAULT_RATE_LIMIT = 100;
export const DEFAULT_RATE_WINDOW = 60000; // 1 minute

// Multipart upload
export const DEFAULT_PART_SIZE = 100 * 1024 * 1024; // 100MB
export const MAX_PART_SIZE = 500 * 1024 * 1024; // 500MB
export const MIN_PART_SIZE = 5 * 1024 * 1024; // 5MB
export const MULTIPART_EXPIRY = 24 * 60 * 60; // 24 hours

// Batch upload
export const MAX_IMMEDIATE_PROCESSING = 10;
export const DEFAULT_CONCURRENCY = 3;
export const MAX_CONCURRENCY = 5;
export const MAX_BATCH_FILES = 50;
export const MAX_BATCH_SIZE = 1.5 * 1024 * 1024 * 1024; // 1.5GB
