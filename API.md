# Storage Gateway API Documentation

**Version:** 2.6.0
**Base URL:** `https://storage-gateway.masipah1973.workers.dev`
**Description:** Multi-provider, multi-vendor storage gateway with automatic failover, security, batch upload, and multipart upload

---

## Table of Contents

1. [Overview](#overview)
2. [Authentication](#authentication)
3. [Providers](#providers)
4. [Account Management](#account-management)
5. [File Operations](#file-operations)
6. [Batch Upload](#batch-upload-multiple-files)
7. [Multipart Upload](#multipart-upload-large-files)
8. [Routing Rules](#routing-rules)
9. [Transform (Cloudinary)](#transform-cloudinary)
10. [API Key Management](#api-key-management)
11. [Rate Limiting](#rate-limiting)
12. [Stats & Settings](#stats--settings)
13. [Auto-Failover System](#auto-failover-system)
14. [Examples](#examples)

---

## Overview

Storage Gateway adalah API untuk mengelola multi-cloud storage dengan fitur:

- **Multi-Provider**: Cloudinary, R2, Sufy
- **Multi-Vendor**: Setiap vendor bisa punya banyak akun
- **Auto-Failover**: Otomatis pindah ke akun berikutnya jika storage penuh
- **Thumbnail + Original**: Cloudinary untuk thumbnail, R2 untuk original
- **Transform**: Image transformation via Cloudinary

### Flow Upload

```
File Upload
    │
    ├─► Primary Storage (Cloudinary/R2/Sufy) dengan auto-failover
    │
    └─► Backup ke R2 (untuk image/video) dengan auto-failover
```

### Flow Download

```
Gallery Display → thumbnailUrl (Cloudinary - compressed, fast)
Download Original → /download/:key → R2 (no egress fee)
```

---

## Authentication

API menggunakan API Key authentication. Semua request memerlukan header:

```
x-api-key: your-api-key
```

atau

```
Authorization: Bearer your-api-key
```

### Permissions

| Permission | Description |
|------------|-------------|
| `read` | GET requests - list, view files/accounts |
| `write` | POST, PATCH - upload, update |
| `delete` | DELETE - remove files/accounts |
| `admin` | Full access - API key management, account management |

### Public Endpoints

Endpoint berikut tidak memerlukan authentication:

| Endpoint | Methods |
|----------|---------|
| `/` | GET |
| `/health` | GET |

### Error Response (Unauthorized)

```json
{
  "success": false,
  "error": "Invalid or missing API key"
}
```

---

## Providers

| Provider | Kegunaan | Features |
|----------|----------|----------|
| `cloudinary` | Image/Video dengan transform | upload, transform, viesus, watermark, face-crop, blur |
| `r2` | Original storage, backup | upload, download, backup, cdn, no egress fee |
| `sufy` | Archive, cold storage | upload, download, archive, deep-archive, tiering |

---

## Account Management

### 1. List Accounts

```http
GET /accounts?vendorId={vendorId}
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| vendorId | string | No | Filter by vendor ID |

**Response:**

```json
{
  "accounts": [
    {
      "id": "acc_1709123456789_abc123def",
      "vendorId": "vendor-001",
      "provider": "cloudinary",
      "name": "Cloudinary Account 1",
      "credentials": { ... },
      "isDefault": true,
      "isActive": true,
      "priority": 0,
      "storageUsed": 1073741824,
      "storageLimit": 10737418240,
      "createdAt": 1709123456,
      "updatedAt": 1709123456
    }
  ],
  "total": 1,
  "vendorId": "vendor-001"
}
```

---

### 2. Get Account

```http
GET /accounts/:id
```

**Response:**

```json
{
  "account": {
    "id": "acc_1709123456789_abc123def",
    "vendorId": "vendor-001",
    "provider": "cloudinary",
    "name": "Cloudinary Account 1",
    "credentials": { ... },
    "isDefault": true,
    "isActive": true,
    "priority": 0,
    "storageUsed": 1073741824,
    "storageLimit": 10737418240,
    "createdAt": 1709123456,
    "updatedAt": 1709123456
  }
}
```

---

### 3. Create Account

```http
POST /accounts
Content-Type: application/json
```

**Request Body:**

```json
{
  "vendorId": "vendor-001",
  "provider": "cloudinary",
  "name": "Cloudinary Account 1",
  "credentials": {
    "cloudName": "your-cloud-name",
    "apiKey": "123456789012345",
    "apiSecret": "abcdefghijklmnopqrstuvwxyz"
  },
  "isDefault": true,
  "priority": 0,
  "storageLimit": 10737418240
}
```

**Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| vendorId | string | No | ID vendor (untuk multi-vendor) |
| provider | string | Yes | `cloudinary`, `r2`, atau `sufy` |
| name | string | Yes | Nama akun untuk identifikasi |
| credentials | object | Yes | Kredensial provider (lihat detail di bawah) |
| isDefault | boolean | No | Set sebagai akun default untuk vendor+provider |
| priority | number | No | Prioritas failover (0 = tertinggi) |
| storageLimit | number | No | Limit storage dalam bytes |

**Credentials per Provider:**

#### Cloudinary

```json
{
  "cloudName": "your-cloud-name",
  "apiKey": "123456789012345",
  "apiSecret": "abcdefghijklmnopqrstuvwxyz",
  "folder": "uploads"
}
```

#### R2

```json
{
  "accountId": "abc123def456",
  "accessKeyId": "abc123def456789012",
  "secretAccessKey": "abcdefghijklmnopqrstuvwxyz1234567890ABCD",
  "bucketName": "my-bucket",
  "publicUrl": "https://cdn.example.com"
}
```

#### Sufy

```json
{
  "accessKeyId": "abc123def456789012",
  "secretAccessKey": "abcdefghijklmnopqrstuvwxyz1234567890ABCD",
  "bucketName": "my-bucket",
  "region": "us-east-1",
  "spaceId": "space-123",
  "publicUrl": "https://cdn.example.com"
}
```

**Response:**

```json
{
  "account": {
    "id": "acc_1709123456789_abc123def",
    "vendorId": "vendor-001",
    "provider": "cloudinary",
    "name": "Cloudinary Account 1",
    ...
  }
}
```

---

### 4. Update Account

```http
PATCH /accounts/:id
Content-Type: application/json
```

**Request Body:**

```json
{
  "name": "Updated Name",
  "isDefault": false,
  "priority": 1,
  "storageLimit": 21474836480,
  "isActive": true
}
```

**Updatable Fields:**

| Field | Type | Description |
|-------|------|-------------|
| name | string | Nama akun |
| credentials | object | Update kredensial (partial update supported) |
| isDefault | boolean | Set sebagai default |
| isActive | boolean | Aktifkan/nonaktifkan akun |
| priority | number | Ubah prioritas failover |
| storageLimit | number | Ubah limit storage |

---

### 5. Delete Account

```http
DELETE /accounts/:id
```

**Response:**

```json
{
  "success": true,
  "message": "Account deleted"
}
```

---

### 6. Test Connection

```http
GET /test/:accountId
```

**Response:**

```json
{
  "success": true,
  "message": "Connected to Cloudinary successfully"
}
```

---

## File Operations

### 1. Upload File

```http
POST /upload
Content-Type: multipart/form-data
```

**FormData Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| file | File | Yes | File to upload |
| vendorId | string | No | Vendor ID (default: "default") |
| filename | string | No | Custom filename (default: original filename) |
| folder | string | No | Folder path in storage |
| accountId | string | No | Specific account to use (skip auto-routing) |
| backupToR2 | string | No | "true" or "false" (default: "true" for images) |

**Example (cURL):**

```bash
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload \
  -F "file=@/path/to/image.jpg" \
  -F "vendorId=vendor-001" \
  -F "folder=photos/2024" \
  -F "backupToR2=true"
```

**Example (JavaScript):**

```javascript
const formData = new FormData();
formData.append('file', fileInput.files[0]);
formData.append('vendorId', 'vendor-001');
formData.append('folder', 'photos/2024');

const response = await fetch('https://storage-gateway.masipah1973.workers.dev/upload', {
  method: 'POST',
  body: formData
});

const result = await response.json();
console.log(result.file.url);          // Primary URL
console.log(result.file.thumbnailUrl); // Thumbnail URL
console.log(result.file.originalUrl);  // R2 URL for download
```

**Response:**

```json
{
  "success": true,
  "file": {
    "id": "file_1709123456789_abc123def",
    "key": "photos/2024/image.jpg",
    "url": "https://res.cloudinary.com/xxx/image/upload/photos/2024/image.jpg",
    "thumbnailUrl": "https://res.cloudinary.com/xxx/image/upload/c_fill,g_auto,w_200,h_200,f_auto,q_auto/photos/2024/image.jpg",
    "originalUrl": "https://cdn.example.com/photos/2024/image.jpg",
    "provider": "cloudinary",
    "accountId": "acc_1709123456789_abc123def",
    "size": 1048576,
    "contentType": "image/jpeg",
    "width": 1920,
    "height": 1080
  },
  "backup": {
    "provider": "r2",
    "accountId": "acc_1709999999999_xyz789",
    "url": "https://cdn.example.com/photos/2024/image.jpg"
  }
}
```

---

### 2. Batch Upload (Multiple Files)

Upload multiple files with concurrent processing and queue system.

```http
POST /upload/batch
Content-Type: multipart/form-data
```

**FormData Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| files | File[] | Yes | Multiple files (use same field name) |
| file[0], file[1], ... | File | Yes | Alternative: numbered file fields |
| vendorId | string | No | Vendor ID (default: "default") |
| folder | string | No | Folder path for all files |
| backupToR2 | string | No | "true" or "false" (default: "true" for images) |
| concurrency | number | No | Concurrent uploads (default: 3, max: 5) |

**Batch Upload Limits:**

| Limit | Value |
|-------|-------|
| Max files per batch | 50 |
| Max file size | 150MB each |
| Max total batch size | 1.5GB |
| Default concurrency | 3 |
| Max concurrency | 5 |

**Example (cURL):**

```bash
# Upload multiple files with same field name
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload/batch \
  -H "x-api-key: your-api-key" \
  -F "files=@photo1.jpg" \
  -F "files=@photo2.jpg" \
  -F "files=@photo3.jpg" \
  -F "vendorId=vendor-001" \
  -F "folder=photos/2024" \
  -F "concurrency=3"
```

**Example (JavaScript):**

```javascript
const formData = new FormData();

// Add multiple files
const files = fileInput.files; // FileList from input
for (let i = 0; i < files.length; i++) {
  formData.append('files', files[i]);
}

formData.append('vendorId', 'vendor-001');
formData.append('folder', 'photos/2024');
formData.append('concurrency', '3');

const response = await fetch('https://storage-gateway.masipah1973.workers.dev/upload/batch', {
  method: 'POST',
  headers: {
    'x-api-key': 'your-api-key'
  },
  body: formData
});

const result = await response.json();
```

**Response (Immediate - ≤10 files):**

```json
{
  "success": true,
  "batchId": "batch_1709123456789_abc123def",
  "status": "completed",
  "total": 5,
  "completed": 5,
  "failed": 0,
  "files": [
    {
      "filename": "photo1.jpg",
      "status": "completed",
      "url": "https://res.cloudinary.com/xxx/photos/2024/photo1.jpg",
      "thumbnailUrl": "https://res.cloudinary.com/xxx/.../photo1.jpg"
    },
    {
      "filename": "photo2.jpg",
      "status": "completed",
      "url": "https://res.cloudinary.com/xxx/photos/2024/photo2.jpg",
      "thumbnailUrl": "https://res.cloudinary.com/xxx/.../photo2.jpg"
    }
    // ... more files
  ]
}
```

**Response (Queued - >10 files):**

```json
{
  "success": true,
  "batchId": "batch_1709123456789_abc123def",
  "status": "processing",
  "total": 25,
  "message": "Batch upload started. Use GET /upload/queue/{batchId} to check status.",
  "statusUrl": "/upload/queue/batch_1709123456789_abc123def"
}
```

---

### 3. Check Batch Upload Status

For large batches (>10 files), check the processing status.

```http
GET /upload/queue/:batchId
```

**Response:**

```json
{
  "success": true,
  "batch": {
    "id": "batch_1709123456789_abc123def",
    "status": "processing",
    "total": 25,
    "completed": 15,
    "failed": 2,
    "concurrency": 3,
    "createdAt": 1709123456,
    "completedAt": null
  }
}
```

**Status Values:**

| Status | Description |
|--------|-------------|
| `processing` | Upload in progress |
| `completed` | All files uploaded successfully |
| `partial` | Some files failed |
| `failed` | All files failed |

---

### 4. Get File Info

```http
GET /file/:key?vendorId={vendorId}
```

**Response:**

```json
{
  "file": {
    "id": "file_1709123456789_abc123def",
    "key": "photos/2024/image.jpg",
    "accountId": "acc_1709123456789_abc123def",
    "provider": "cloudinary",
    "filename": "image.jpg",
    "size": 1048576,
    "contentType": "image/jpeg",
    "width": 1920,
    "height": 1080,
    "url": "https://res.cloudinary.com/xxx/image/upload/photos/2024/image.jpg",
    "thumbnailUrl": "https://res.cloudinary.com/xxx/image/upload/c_fill.../photos/2024/image.jpg",
    "originalUrl": "https://cdn.example.com/photos/2024/image.jpg",
    "backupStatus": "completed",
    "createdAt": 1709123456,
    "updatedAt": 1709123456
  }
}
```

---

### 5. Download File

```http
GET /file/:key?download=true
```

Returns the file as attachment.

---

### 6. Download Original (from R2)

```http
GET /download/:key
```

Serves the original file from R2 (no egress fee).

**Response:** 302 Redirect to R2 URL or file stream

**Example:**

```bash
# Direct download
curl -L https://storage-gateway.masipah1973.workers.dev/download/photos/2024/image.jpg -o image.jpg
```

---

### 7. Delete File

```http
DELETE /file/:key?vendorId={vendorId}
```

**Response:**

```json
{
  "success": true,
  "message": "File deleted"
}
```

---

## Multipart Upload (Large Files)

Multipart upload memungkinkan upload file besar (>5GB) dengan membagi file menjadi bagian-bagian kecil (chunks) yang diupload secara parallel.

**Kapan menggunakan Multipart Upload:**
- File size > 5GB
- Untuk upload file besar dengan resume capability
- Jika ingin upload bagian-bagian file secara parallel
- Untuk mengurangi retry cost jika upload gagal

**Perbedaan dengan Batch Upload:**

| Fitur | Multipart Upload | Batch Upload |
|-------|------------------|--------------|
| Tujuan | 1 file besar | Banyak file kecil |
| Use case | Video 10GB, Archive 50GB | 100 foto, 50 dokumen |
| Process | 1 file → banyak chunks | Banyak file → queue |
| Resume | Ya, per chunk | Tidak |

### 1. Initialize Multipart Upload

Mulai sesi multipart upload untuk file besar.

```http
POST /multipart
Content-Type: application/json
```

**Request Body:**

```json
{
  "filename": "video-project.mp4",
  "fileSize": 10737418240,
  "contentType": "video/mp4",
  "vendorId": "default",
  "folder": "videos/2024",
  "partSize": 104857600,
  "metadata": {
    "description": "Project video",
    "client": "client-001"
  }
}
```

**Request Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| filename | string | Yes | Nama file |
| fileSize | number | Yes | Ukuran file dalam bytes |
| contentType | string | No | MIME type (default: dari filename) |
| vendorId | string | No | Vendor ID (default: "default") |
| folder | string | No | Folder path |
| partSize | number | No | Ukuran per chunk (default: 100MB) |
| metadata | object | No | Metadata tambahan |

**Part Size Guidelines:**

| File Size | Recommended Part Size |
|-----------|----------------------|
| < 10GB | 100MB (default) |
| 10GB - 50GB | 250MB |
| > 50GB | 500MB (max) |

**Response:**

```json
{
  "success": true,
  "multipart": {
    "id": "mp_1709123456789_abc123",
    "uploadId": "upload_xyz789",
    "key": "videos/2024/video-project.mp4",
    "partSize": 104857600,
    "totalParts": 103,
    "expiresAt": 1709219856
  },
  "message": "Multipart upload initialized. Upload parts using PUT /multipart/:id/:partNumber"
}
```

**Example (JavaScript):**

```javascript
// Initialize multipart upload for 10GB video
const response = await fetch('https://your-worker.workers.dev/multipart', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': 'your-api-key'
  },
  body: JSON.stringify({
    filename: 'video-project.mp4',
    fileSize: 10737418240, // 10GB
    contentType: 'video/mp4',
    folder: 'videos/2024'
  })
});

const { multipart } = await response.json();
console.log('Upload ID:', multipart.id);
console.log('Total parts:', multipart.totalParts);
```

---

### 2. Upload Part

Upload satu bagian (chunk) dari file.

```http
PUT /multipart/:id/:partNumber
Content-Type: application/octet-stream
```

**Path Parameters:**

| Parameter | Description |
|-----------|-------------|
| id | Multipart upload ID dari response initialize |
| partNumber | Nomor part (1 sampai totalParts) |

**Request Body:** Binary data (chunk file)

**Response:**

```json
{
  "success": true,
  "part": {
    "partNumber": 1,
    "size": 104857600,
    "etag": "\"abc123def456\"",
    "status": "uploaded"
  },
  "progress": {
    "uploadedParts": 1,
    "totalParts": 103,
    "percentage": 0.97
  }
}
```

**Example (JavaScript - Parallel Upload):**

```javascript
const multipartId = 'mp_1709123456789_abc123';
const file = videoFile; // File object
const partSize = 100 * 1024 * 1024; // 100MB
const totalParts = Math.ceil(file.size / partSize);

// Upload parts in parallel (5 at a time)
const parallelUploads = 5;

for (let i = 0; i < totalParts; i += parallelUploads) {
  const uploadPromises = [];

  for (let j = 0; j < parallelUploads && (i + j) < totalParts; j++) {
    const partNumber = i + j + 1;
    const start = partNumber * partSize;
    const end = Math.min(start + partSize, file.size);
    const chunk = file.slice(start, end);

    uploadPromises.push(
      fetch(`https://your-worker.workers.dev/multipart/${multipartId}/${partNumber}`, {
        method: 'PUT',
        headers: {
          'x-api-key': 'your-api-key'
        },
        body: chunk
      })
    );
  }

  // Wait for batch to complete
  await Promise.all(uploadPromises);
  console.log(`Uploaded parts ${i + 1} to ${Math.min(i + parallelUploads, totalParts)}`);
}
```

---

### 3. Get Multipart Upload Status

Cek progress multipart upload.

```http
GET /multipart/:id
```

**Response:**

```json
{
  "success": true,
  "multipart": {
    "id": "mp_1709123456789_abc123",
    "uploadId": "upload_xyz789",
    "filename": "video-project.mp4",
    "totalSize": 10737418240,
    "totalParts": 103,
    "uploadedParts": 50,
    "partSize": 104857600,
    "status": "pending",
    "progress": {
      "percentage": 48.54,
      "uploadedBytes": 5242880000,
      "remainingParts": 53
    },
    "createdAt": 1709123456,
    "expiresAt": 1709219856
  }
}
```

**Status Values:**

| Status | Description |
|--------|-------------|
| `pending` | Upload in progress |
| `completed` | Upload completed successfully |
| `aborted` | Upload was cancelled |
| `expired` | Upload expired (24 hours) |

---

### 4. Complete Multipart Upload

Finalize upload setelah semua parts diupload.

```http
POST /multipart/:id/complete
```

**Response:**

```json
{
  "success": true,
  "file": {
    "id": "file_1709123456789_xyz789",
    "key": "videos/2024/video-project.mp4",
    "url": "https://r2.example.com/videos/2024/video-project.mp4",
    "size": 10737418240,
    "contentType": "video/mp4",
    "provider": "r2",
    "accountId": "acc_1709123456789_abc123"
  }
}
```

**Example (Complete Upload):**

```javascript
// After all parts uploaded
const response = await fetch(`https://your-worker.workers.dev/multipart/${multipartId}/complete`, {
  method: 'POST',
  headers: {
    'x-api-key': 'your-api-key'
  }
});

const result = await response.json();
console.log('File uploaded:', result.file.url);
```

---

### 5. Abort Multipart Upload

Batalkan multipart upload yang sedang berlangsung.

```http
DELETE /multipart/:id
```

**Response:**

```json
{
  "success": true,
  "message": "Multipart upload aborted"
}
```

**Note:** Semua parts yang sudah diupload akan dihapus dari storage.

---

### Multipart Upload Flow Example

```javascript
// 1. Initialize
const initResponse = await fetch('https://your-worker.workers.dev/multipart', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': 'your-api-key'
  },
  body: JSON.stringify({
    filename: 'large-video.mp4',
    fileSize: largeFile.size,
    contentType: 'video/mp4'
  })
});

const { multipart } = await initResponse.json();

// 2. Upload all parts (parallel)
const partSize = multipart.partSize;
const totalParts = multipart.totalParts;

for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
  const start = (partNumber - 1) * partSize;
  const end = Math.min(start + partSize, largeFile.size);
  const chunk = largeFile.slice(start, end);

  await fetch(`https://your-worker.workers.dev/multipart/${multipart.id}/${partNumber}`, {
    method: 'PUT',
    headers: { 'x-api-key': 'your-api-key' },
    body: chunk
  });

  console.log(`Part ${partNumber}/${totalParts} uploaded`);
}

// 3. Complete upload
const completeResponse = await fetch(`https://your-worker.workers.dev/multipart/${multipart.id}/complete`, {
  method: 'POST',
  headers: { 'x-api-key': 'your-api-key' }
});

const result = await completeResponse.json();
console.log('Upload complete:', result.file.url);
```

---

## Routing Rules

Routing rules digunakan untuk menentukan akun mana yang digunakan berdasarkan kondisi file.

### 1. List Rules

```http
GET /rules?vendorId={vendorId}
```

---

### 2. Create Rule

```http
POST /rules
Content-Type: application/json
```

**Request Body:**

```json
{
  "vendorId": "vendor-001",
  "name": "Large Images to Cloudinary Pro",
  "description": "Route large images to premium account",
  "condition": {
    "fileType": "image",
    "minSize": 1048576,
    "maxSize": 52428800,
    "mimeType": "image/"
  },
  "action": {
    "primaryAccount": "acc_premium_cloudinary",
    "backupAccount": "acc_backup_r2",
    "autoBackup": true
  },
  "priority": 10,
  "enabled": true
}
```

**Condition Fields:**

| Field | Type | Description |
|-------|------|-------------|
| fileType | string | `image`, `video`, `document`, `archive`, `raw`, `all` |
| extensions | string[] | File extensions, e.g., `["jpg", "png"]` |
| minSize | number | Minimum file size in bytes |
| maxSize | number | Maximum file size in bytes |
| mimeType | string | MIME type pattern |

**Action Fields:**

| Field | Type | Description |
|-------|------|-------------|
| primaryAccount | string | Account ID for primary storage |
| backupAccount | string | Account ID for backup |
| autoBackup | boolean | Enable auto backup |
| transform | object | Transform options |

---

### 3. Update Rule

```http
PATCH /rules/:id
```

---

### 4. Delete Rule

```http
DELETE /rules/:id
```

---

## Transform (Cloudinary)

Transformasi gambar hanya tersedia untuk file yang diupload ke Cloudinary.

### Basic Transform

```http
GET /transform/:key?w=300&h=200&fit=crop&format=webp&quality=auto
```

**Query Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| w | number | Width |
| h | number | Height |
| fit | string | `crop`, `fill`, `scale`, `pad`, `limit` |
| format | string | `webp`, `avif`, `jpg`, `png`, `auto` |
| quality | string/number | `auto`, `auto:good`, `auto:best`, or 1-100 |
| effect | string | Cloudinary effect name |
| redirect | string | `true` (default) or `false` |

**Example:**

```bash
# Resize to 300x200, auto format and quality
curl -L "https://storage-gateway.masipah1973.workers.dev/transform/photos/2024/image.jpg?w=300&h=200&fit=crop" -o thumbnail.jpg
```

### Special Transforms

#### VIESUS AI Enhancement

```http
GET /transform/:key?viesus=true
```

Auto-enhance image quality using VIESUS AI.

#### Face Crop

```http
GET /transform/:key?faceCrop=true&w=200&h=200
```

Auto-detect face and crop around it.

#### Blur

```http
GET /transform/:key?blur=100
```

Apply blur effect (radius: 1-2000).

#### Watermark

```http
GET /transform/:key?watermark=my_watermark_public_id
```

Overlay watermark image.

---

## API Key Management

API Key management memerlukan permission `admin`.

### 1. List API Keys

```http
GET /api-keys
```

**Response:**

```json
{
  "keys": [
    {
      "id": "key_1709123456789_abc123",
      "name": "My App Key",
      "permissions": "[\"read\", \"write\"]",
      "rate_limit": 1000,
      "is_active": 1,
      "last_used_at": 1709123456,
      "expires_at": null,
      "created_at": 1709123000
    }
  ]
}
```

---

### 2. Create API Key

```http
POST /api-keys
Content-Type: application/json
```

**Request Body:**

```json
{
  "name": "My App Key",
  "permissions": ["read", "write"],
  "rateLimit": 1000,
  "expiresIn": 2592000
}
```

**Fields:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| name | string | Yes | Key name for identification |
| permissions | string[] | No | Permissions array (default: `["read"]`) |
| rateLimit | number | No | Requests per minute (default: 1000) |
| expiresIn | number | No | Expiry in seconds (optional) |

**Valid Permissions:** `read`, `write`, `delete`, `admin`

**Response:**

```json
{
  "id": "key_1709123456789_abc123",
  "name": "My App Key",
  "apiKey": "sg_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  "permissions": ["read", "write"],
  "message": "Save this API key securely. It will not be shown again."
}
```

**⚠️ Important:** The `apiKey` is only shown once. Save it securely!

---

### 3. Get API Key

```http
GET /api-keys/:id
```

**Response:**

```json
{
  "key": {
    "id": "key_1709123456789_abc123",
    "name": "My App Key",
    "permissions": "[\"read\", \"write\"]",
    "rate_limit": 1000,
    "is_active": 1,
    "last_used_at": 1709123456,
    "expires_at": null,
    "created_at": 1709123000
  }
}
```

---

### 4. Update API Key

```http
PATCH /api-keys/:id
Content-Type: application/json
```

**Request Body:**

```json
{
  "name": "Updated Key Name",
  "isActive": false,
  "rateLimit": 500
}
```

**Updatable Fields:**

| Field | Type | Description |
|-------|------|-------------|
| name | string | Key name |
| permissions | string[] | Update permissions |
| isActive | boolean | Enable/disable key |
| rateLimit | number | Requests per minute |

---

### 5. Delete API Key

```http
DELETE /api-keys/:id
```

**Response:**

```json
{
  "success": true,
  "message": "API key deleted"
}
```

---

## Rate Limiting

Rate limiting diterapkan per-IP address dengan limits berbeda per endpoint type.

### Rate Limit Presets

| Endpoint Type | Limit | Window |
|---------------|-------|--------|
| Read (GET) | 500 requests | 1 minute |
| Write (POST/PATCH) | 100 requests | 1 minute |
| Upload | 30 requests | 1 minute |
| Admin | 50 requests | 1 minute |

### Rate Limit Headers

```
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 1709123516000
```

### Rate Limit Exceeded Response

```json
{
  "success": false,
  "error": "Rate limit exceeded. Please try again later."
}
```

---

## Stats & Settings

### Get Stats

```http
GET /stats?vendorId={vendorId}
```

**Response:**

```json
{
  "vendorId": "vendor-001",
  "accounts": {
    "total": 5,
    "byProvider": {
      "cloudinary": 2,
      "r2": 2,
      "sufy": 1
    }
  },
  "rules": {
    "total": 3,
    "enabled": 2
  },
  "files": {
    "total": 1250,
    "totalSize": 5368709120
  }
}
```

---

### Get Settings

```http
GET /settings
```

**Response:**

```json
{
  "settings": {
    "default_provider": "cloudinary",
    "auto_backup": "true",
    "backup_provider": "r2",
    "transform_default": "{\"quality\": \"auto:good\", \"format\": \"auto\"}"
  }
}
```

---

## Auto-Failover System

### How It Works

```
Upload Request
     │
     ▼
Check Account #1 Storage
     │
     ├── Space Available → Upload to #1
     │
     └── Storage Full/Quota Exceeded
            │
            ▼
         Check Account #2
            │
            ├── Space Available → Upload to #2
            │
            └── Storage Full
                   │
                   ▼
                Check Account #3...
                   │
                   └── All Full → Error
```

### Priority System

- Lower priority number = higher priority
- `priority: 0` = first choice
- `priority: 10` = last resort
- Accounts sorted by priority ascending

### Storage Limit Tracking

```json
{
  "storageUsed": 5368709120,   // 5GB used
  "storageLimit": 10737418240  // 10GB limit
}
```

### Setting Storage Limit

```bash
# Create account with 10GB limit
curl -X POST https://storage-gateway.masipah1973.workers.dev/accounts \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "vendor-001",
    "provider": "cloudinary",
    "name": "Cloudinary 10GB",
    "credentials": {...},
    "storageLimit": 10737418240,
    "priority": 0
  }'
```

### Storage Unit Reference

| Unit | Bytes |
|------|-------|
| 1 MB | 1,048,576 |
| 10 MB | 10,485,760 |
| 100 MB | 104,857,600 |
| 1 GB | 1,073,741,824 |
| 10 GB | 10,737,418,240 |
| 100 GB | 107,374,182,400 |
| 1 TB | 1,099,511,627,776 |

### Detected Error Patterns

System akan mendeteksi error berikut sebagai "storage full":

- `storage quota exceeded`
- `quota exceeded`
- `storage full`
- `out of storage`
- `no space left`
- `insufficient storage`
- `storage limit exceeded`
- `account limit exceeded`
- `disk quota`
- `usage limit`
- `capacity exceeded`

---

## Examples

### Complete Setup Example

```bash
# 1. Create Cloudinary accounts (multi-account for failover)
curl -X POST https://storage-gateway.masipah1973.workers.dev/accounts \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "my-app",
    "provider": "cloudinary",
    "name": "Cloudinary Primary",
    "credentials": {
      "cloudName": "my-cloud-1",
      "apiKey": "123456789",
      "apiSecret": "secret123"
    },
    "isDefault": true,
    "priority": 0,
    "storageLimit": 10737418240
  }'

curl -X POST https://storage-gateway.masipah1973.workers.dev/accounts \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "my-app",
    "provider": "cloudinary",
    "name": "Cloudinary Secondary",
    "credentials": {
      "cloudName": "my-cloud-2",
      "apiKey": "987654321",
      "apiSecret": "secret456"
    },
    "isDefault": false,
    "priority": 1,
    "storageLimit": 10737418240
  }'

# 2. Create R2 accounts for backup
curl -X POST https://storage-gateway.masipah1973.workers.dev/accounts \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "my-app",
    "provider": "r2",
    "name": "R2 Primary Backup",
    "credentials": {
      "accountId": "abc123",
      "accessKeyId": "key123",
      "secretAccessKey": "secret123",
      "bucketName": "my-backup-bucket",
      "publicUrl": "https://cdn.myapp.com"
    },
    "isDefault": true,
    "priority": 0,
    "storageLimit": 107374182400
  }'

curl -X POST https://storage-gateway.masipah1973.workers.dev/accounts \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "my-app",
    "provider": "r2",
    "name": "R2 Secondary Backup",
    "credentials": {
      "accountId": "def456",
      "accessKeyId": "key456",
      "secretAccessKey": "secret456",
      "bucketName": "my-backup-bucket-2",
      "publicUrl": "https://cdn2.myapp.com"
    },
    "isDefault": false,
    "priority": 1,
    "storageLimit": 107374182400
  }'

# 3. Upload file (auto failover enabled)
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload \
  -F "file=@photo.jpg" \
  -F "vendorId=my-app" \
  -F "folder=photos"

# 4. Get thumbnail
curl -L "https://storage-gateway.masipah1973.workers.dev/transform/photos/photo.jpg?w=300&h=200&fit=crop" -o thumbnail.jpg

# 5. Download original from R2
curl -L "https://storage-gateway.masipah1973.workers.dev/download/photos/photo.jpg" -o original.jpg
```

### JavaScript/TypeScript Integration

```typescript
// lib/storage.ts
const STORAGE_URL = 'https://storage-gateway.masipah1973.workers.dev';

interface UploadResponse {
  success: boolean;
  file: {
    id: string;
    key: string;
    url: string;
    thumbnailUrl: string;
    originalUrl: string;
    provider: string;
    accountId: string;
    size: number;
    contentType: string;
    width?: number;
    height?: number;
  };
  backup?: {
    provider: string;
    accountId: string;
    url: string;
  };
}

export async function uploadFile(
  file: File,
  options: {
    vendorId?: string;
    folder?: string;
    backupToR2?: boolean;
  } = {}
): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  
  if (options.vendorId) {
    formData.append('vendorId', options.vendorId);
  }
  if (options.folder) {
    formData.append('folder', options.folder);
  }
  if (options.backupToR2 !== undefined) {
    formData.append('backupToR2', options.backupToR2.toString());
  }

  const response = await fetch(`${STORAGE_URL}/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`Upload failed: ${response.statusText}`);
  }

  return response.json();
}

export function getThumbnailUrl(key: string, width = 200, height = 200): string {
  return `${STORAGE_URL}/transform/${key}?w=${width}&h=${height}&fit=crop`;
}

export function getOriginalUrl(key: string): string {
  return `${STORAGE_URL}/download/${key}`;
}

// Usage
async function example() {
  const result = await uploadFile(file, {
    vendorId: 'my-app',
    folder: 'photos/2024',
  });

  // Use in gallery
  const thumbnailUrl = result.file.thumbnailUrl;
  
  // Use for download
  const downloadUrl = result.file.originalUrl;
  
  // Custom transform
  const customUrl = getThumbnailUrl(result.file.key, 400, 300);
}
```

### Next.js API Route Example

```typescript
// app/api/upload/route.ts
import { NextRequest, NextResponse } from 'next/server';

const STORAGE_URL = process.env.STORAGE_GATEWAY_URL!;
const VENDOR_ID = process.env.VENDOR_ID!;

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const file = formData.get('file') as File;

  if (!file) {
    return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  }

  const uploadFormData = new FormData();
  uploadFormData.append('file', file);
  uploadFormData.append('vendorId', VENDOR_ID);
  uploadFormData.append('folder', formData.get('folder') as string || 'uploads');

  const response = await fetch(`${STORAGE_URL}/upload`, {
    method: 'POST',
    body: uploadFormData,
  });

  const result = await response.json();

  return NextResponse.json(result, { status: response.status });
}
```

---

## Error Responses

All errors follow this format:

```json
{
  "success": false,
  "error": "Error message here"
}
```

### Common Error Codes

| Code | Description |
|------|-------------|
| 400 | Bad request - missing required fields |
| 404 | Resource not found |
| 405 | Method not allowed |
| 500 | Internal server error |
| 507 | Storage full (all accounts) |

---

## Database Schema

### Accounts Table

```sql
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  vendor_id TEXT,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  credentials TEXT NOT NULL,
  is_default BOOLEAN DEFAULT 0,
  is_active BOOLEAN DEFAULT 1,
  priority INTEGER DEFAULT 0,
  storage_used INTEGER DEFAULT 0,
  storage_limit INTEGER,
  created_at INTEGER,
  updated_at INTEGER
);
```

### Files Table

```sql
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  filename TEXT NOT NULL,
  size INTEGER,
  content_type TEXT,
  width INTEGER,
  height INTEGER,
  url TEXT,
  thumbnail_url TEXT,
  original_url TEXT,
  backup_account_id TEXT,
  backup_url TEXT,
  backup_status TEXT DEFAULT 'none',
  created_at INTEGER,
  updated_at INTEGER
);
```

### API Keys Table

```sql
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL DEFAULT '["read"]',
  rate_limit INTEGER DEFAULT 1000,
  is_active BOOLEAN DEFAULT 1,
  last_used_at INTEGER,
  expires_at INTEGER,
  created_at INTEGER
);
```

### Upload Batches Table

```sql
CREATE TABLE upload_batches (
  id TEXT PRIMARY KEY,
  vendor_id TEXT DEFAULT 'default',
  total_files INTEGER DEFAULT 0,
  completed_files INTEGER DEFAULT 0,
  failed_files INTEGER DEFAULT 0,
  concurrency INTEGER DEFAULT 3,
  status TEXT DEFAULT 'processing',
  created_at INTEGER,
  completed_at INTEGER
);
```

### Audit Log Table

```sql
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  account_id TEXT,
  details TEXT,
  ip_address TEXT,
  user_agent TEXT,
  created_at INTEGER
);
```

---

## Support

For issues or questions, please contact the development team or refer to the source code at `/home/eouser/storage-gateway`.
