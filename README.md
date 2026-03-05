# Storage Gateway

**Multi-provider, multi-vendor storage gateway dengan automatic failover, security, dan batch upload.**

[![Version](https://img.shields.io/badge/version-2.5.0-blue.svg)]()
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-orange.svg)](https://workers.cloudflare.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue.svg)](https://www.typescriptlang.org/)

---

## Features

| Feature | Description |
|---------|-------------|
| **Multi-Provider** | Cloudinary, R2, Sufy |
| **Multi-Vendor** | Setiap vendor bisa punya banyak akun |
| **Auto-Failover** | Otomatis pindah ke akun berikutnya jika storage penuh |
| **Batch Upload** | Upload banyak file dengan concurrent processing dan queue |
| **Multipart Upload** | Upload file besar (>5GB) dengan chunked upload |
| **Security** | API Key authentication, rate limiting, credentials encryption (AES-GCM) |
| **Thumbnail + Original** | Cloudinary untuk thumbnail, R2 untuk original (no egress fee) |
| **Image Transform** | Resize, crop, blur, watermark, face detection |

---

## Quick Start

### 1. Install & Deploy

```bash
npm install
npm run deploy
```

### 2. Set Secrets

```bash
# Encryption key for credentials (32+ characters recommended)
wrangler secret put ENCRYPTION_KEY

# Master API key for development/admin
wrangler secret put API_KEY
```

### 3. Create API Key

```bash
curl -X POST https://your-worker.workers.dev/api-keys \
  -H "x-api-key: <MASTER_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"name": "My App", "permissions": ["read", "write"]}'
```

### 4. Create Storage Account

```bash
curl -X POST https://your-worker.workers.dev/accounts \
  -H "x-api-key: <ADMIN_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "vendorId": "my-app",
    "provider": "cloudinary",
    "name": "Cloudinary Primary",
    "credentials": {
      "cloudName": "your-cloud-name",
      "apiKey": "123456789",
      "apiSecret": "your-secret"
    },
    "priority": 0,
    "storageLimit": 10737418240
  }'
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     Storage Gateway                          │
│                  (Cloudflare Workers)                        │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐       │
│  │  Cloudinary  │  │      R2      │  │     Sufy     │       │
│  │  (Transform) │  │  (Original)  │  │   (Archive)  │       │
│  │  (Thumbnail) │  │   (Backup)   │  │              │       │
│  └──────────────┘  └──────────────┘  └──────────────┘       │
│                                                              │
│  Features:                                                   │
│  • Auto-failover when storage full                          │
│  • Parallel queries for performance                          │
│  • Background backup processing                              │
│  • Rate limiting per endpoint                                │
│  • Encrypted credentials storage                             │
│  • Batch upload with queue                                   │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

---

## API Overview

### Base URL

```
https://your-worker.workers.dev
```

### Authentication

```bash
curl -H "x-api-key: sg_xxx" https://your-worker.workers.dev/upload
```

### Main Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/upload` | POST | Single file upload |
| `/upload/batch` | POST | Multiple files upload (with queue) |
| `/upload/queue/:id` | GET | Check batch upload status |
| `/file/:key` | GET/DELETE | Get file info or delete |
| `/download/:key` | GET | Download original from R2 |
| `/transform/:key` | GET | Transform image (Cloudinary) |
| `/accounts` | CRUD | Manage storage accounts |
| `/api-keys` | CRUD | Manage API keys (admin only) |
| `/rules` | CRUD | File routing rules |
| `/stats` | GET | Storage statistics |

---

## Usage Examples

### Single Upload

```bash
curl -X POST https://your-worker.workers.dev/upload \
  -H "x-api-key: your-api-key" \
  -F "file=@photo.jpg" \
  -F "vendorId=my-app" \
  -F "folder=photos/2024"
```

**Response:**

```json
{
  "success": true,
  "file": {
    "id": "file_xxx",
    "key": "photos/2024/photo.jpg",
    "url": "https://res.cloudinary.com/xxx/photos/2024/photo.jpg",
    "thumbnailUrl": "https://res.cloudinary.com/xxx/.../photo.jpg",
    "originalUrl": "https://cdn.example.com/photos/2024/photo.jpg"
  }
}
```

### Batch Upload

```bash
curl -X POST https://your-worker.workers.dev/upload/batch \
  -H "x-api-key: your-api-key" \
  -F "files=@photo1.jpg" \
  -F "files=@photo2.jpg" \
  -F "files=@photo3.jpg" \
  -F "concurrency=3"
```

**Response (≤10 files - immediate):**

```json
{
  "success": true,
  "batchId": "batch_xxx",
  "status": "completed",
  "total": 3,
  "completed": 3,
  "failed": 0,
  "files": [...]
}
```

**Response (>10 files - queued):**

```json
{
  "success": true,
  "batchId": "batch_xxx",
  "status": "processing",
  "total": 25,
  "statusUrl": "/upload/queue/batch_xxx"
}
```

### Image Transform

```bash
# Resize
curl -L "https://your-worker.workers.dev/transform/photo.jpg?w=300&h=200&fit=crop"

# Blur
curl -L "https://your-worker.workers.dev/transform/photo.jpg?blur=100"

# Face crop
curl -L "https://your-worker.workers.dev/transform/photo.jpg?faceCrop=true&w=200&h=200"
```

---

## Upload Flow

```
Upload Request
     │
     ├── Check Rate Limit (per endpoint type)
     │
     ├── Validate Input (file size, path, filename)
     │
     ├── Find Account (with storage available)
     │   └── Check storageUsed vs storageLimit
     │
     ├── Upload to Primary Provider
     │   └── If full → Auto-failover to next account
     │
     ├── Background Backup to R2 (for images/videos)
     │   └── Using ctx.waitUntil() - non-blocking
     │
     └── Return Response
         ├── url (primary)
         ├── thumbnailUrl (for gallery)
         └── originalUrl (for download, no egress fee)
```

---

## Configuration

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ENCRYPTION_KEY` | Yes | Key for AES-GCM encryption of credentials |
| `API_KEY` | No | Master API key for development/admin access |
| `ALLOWED_ORIGINS` | No | CORS origins, comma-separated (default: `*`) |
| `ALLOWED_REDIRECT_HOSTS` | No | Allowed hosts for redirects |

### Rate Limit Presets

| Endpoint Type | Limit (req/min) |
|---------------|-----------------|
| Read (GET) | 500 |
| Write (POST/PATCH) | 100 |
| Upload | 30 |
| Admin | 50 |

### Batch Upload Limits

| Limit | Value |
|-------|-------|
| Max files per batch | 50 |
| Max file size | 150MB each |
| Max total batch size | 1.5GB |
| Default concurrency | 3 |
| Max concurrency | 5 |
| Immediate threshold | 10 files (≤10 returns immediately) |

---

## Providers

### Cloudinary (Images/Videos)

```json
{
  "cloudName": "your-cloud-name",
  "apiKey": "123456789012345",
  "apiSecret": "your-api-secret",
  "folder": "uploads"
}
```

**Features:** Image/Video Transform, VIESUS AI Enhancement, Watermark, Face Detection, Blur

### R2 (Original Storage)

```json
{
  "accountId": "abc123def456",
  "accessKeyId": "your-access-key",
  "secretAccessKey": "your-secret-key",
  "bucketName": "my-bucket",
  "publicUrl": "https://cdn.example.com"
}
```

**Features:** No egress fee, Original file storage, Backup storage, CDN

### Sufy (Archive)

```json
{
  "accessKeyId": "your-access-key",
  "secretAccessKey": "your-secret-key",
  "bucketName": "my-bucket",
  "region": "us-east-1",
  "publicUrl": "https://cdn.example.com"
}
```

**Features:** Archive storage, Deep Archive, Storage tiering

---

## Security

### API Key Permissions

| Permission | Description |
|------------|-------------|
| `read` | GET requests - list, view files/accounts |
| `write` | POST, PATCH - upload, update |
| `delete` | DELETE - remove files/accounts |
| `admin` | Full access - API key management, account management |

### Security Features

| Feature | Description |
|---------|-------------|
| API Key Authentication | All endpoints require valid API key (except `/` and `/health`) |
| Credentials Encryption | AES-GCM encryption for stored provider credentials |
| Rate Limiting | Per-IP, per-endpoint type rate limits |
| Input Validation | Path sanitization, filename sanitization, file validation |
| Audit Logging | All auth events, uploads, admin operations logged |
| CORS Protection | Configurable allowed origins |
| Security Headers | HSTS, X-Frame-Options, X-Content-Type-Options, etc. |

---

## Database

Using Cloudflare D1 (SQLite):

```bash
# Run migrations
wrangler d1 execute storage-gateway-db --remote --file=db/schema.sql
wrangler d1 execute storage-gateway-db --remote --file=db/migration-vendor.sql
wrangler d1 execute storage-gateway-db --remote --file=db/migration-queue.sql
```

### Tables

| Table | Description |
|-------|-------------|
| `accounts` | Storage provider accounts with encrypted credentials |
| `files` | Uploaded file records with URLs and metadata |
| `api_keys` | API key management with hashed keys |
| `upload_batches` | Batch upload tracking and status |
| `upload_queue` | Individual file queue for large batches |
| `routing_rules` | File routing rules based on conditions |
| `audit_log` | Security audit trail |
| `settings` | Global settings |
| `albums` | Photo album organization |

---

## Project Structure

```
storage-gateway/
├── db/
│   ├── schema.sql           # Main database schema
│   ├── migration-*.sql      # Database migrations
├── src/
│   ├── worker.ts            # Main worker entry point
│   ├── security.ts          # Security module (auth, rate limit, encryption)
│   ├── db.ts                # Database queries
│   ├── types/
│   │   └── index.ts         # TypeScript types
│   └── providers/
│       ├── cloudinary.ts    # Cloudinary provider
│       ├── r2.ts            # R2 provider
│       └── sufy.ts          # Sufy provider
├── API.md                   # Complete API documentation
├── SECURITY_AUDIT.md        # Security audit report
├── wrangler.toml            # Cloudflare Workers config
└── package.json
```

---

## Development

```bash
# Run locally
npm run dev

# Type check
npx tsc --noEmit

# Deploy
npm run deploy

# View logs
wrangler tail

# Create secret
wrangler secret put ENCRYPTION_KEY
wrangler secret put API_KEY
```

---

## Documentation

| File | Description |
|------|-------------|
| [API.md](./API.md) | Complete API documentation with all endpoints |
| [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) | Security audit report and recommendations |

---

## Feature Status

### Implemented

- [x] Multi-provider support (Cloudinary, R2, Sufy)
- [x] Multi-vendor support with vendorId
- [x] Auto-failover when storage full
- [x] Batch upload with queue system
- [x] Multipart upload for large files (5GB+)
- [x] API Key authentication with permissions
- [x] Rate limiting (per endpoint type)
- [x] Credentials encryption (AES-GCM)
- [x] Input validation & sanitization
- [x] Audit logging
- [x] Image transformation (Cloudinary)
- [x] Thumbnail + Original separation
- [x] Background backup to R2
- [x] File content validation (magic numbers)

### Planned

- [ ] Presigned URLs for direct upload
- [ ] WebSocket/SSE for upload progress
- [ ] File versioning
- [ ] Custom domains per account

---

## License

MIT
