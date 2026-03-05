# Caching Layer Implementation

## Overview

Caching layer menggunakan **Cloudflare KV** untuk menyimpan data yang sering diakses, mengurangi query ke D1 database dan meningkatkan performa.

## Architecture

```
Request → Cache Check (KV) → Response (1-5ms)
         ↓ (cache miss)
         Database Query (D1) → Cache Store → Response (50-100ms)
```

## What Gets Cached

| Data Type | TTL | Cache Key | Reason |
|-----------|-----|-----------|---------|
| **File Metadata** | 1 hour | `file:{key}` | Sering diakses untuk download/info |
| **Account Info** | 30 min | `account:{id}` | Dibutuhkan setiap upload |
| **API Keys** | 15 min | `apikey:{hash}` | Validasi setiap request |
| **Routing Rules** | 1 hour | `rules:vendor:{id}` | Jarang berubah |

## New Endpoints

### Cache Management (Admin Only)

```bash
# Invalidate specific file cache
POST /cache/invalidate
{
  "type": "file",
  "key": "photos/wedding.jpg"
}

# Invalidate vendor cache
POST /cache/invalidate
{
  "type": "vendor", 
  "vendorId": "vendor-a"
}

# Invalidate all cache
POST /cache/invalidate
{
  "type": "all"
}

# Get cache stats
GET /cache/stats
```

### Enhanced File Operations

```bash
# Get file info (cached)
GET /file/photos/wedding.jpg
# Response includes "cached": true

# Delete file (with cache invalidation)
DELETE /file/photos/wedding.jpg
```

## Performance Improvements

### Before (No Cache)
```
GET /file/photo.jpg → D1 Query (80ms) → Response
GET /file/photo.jpg → D1 Query (80ms) → Response  
GET /file/photo.jpg → D1 Query (80ms) → Response
```

### After (With Cache)
```
GET /file/photo.jpg → D1 Query (80ms) → Cache Store → Response
GET /file/photo.jpg → KV Cache (2ms) → Response ⚡
GET /file/photo.jpg → KV Cache (2ms) → Response ⚡
```

**Result: 40x faster for cached requests**

## Usage Examples

### JavaScript Client
```javascript
// File info with caching
const response = await fetch('/file/photo.jpg', {
  headers: { 'x-api-key': API_KEY }
});

const { file, cached } = await response.json();
console.log('From cache:', cached); // true/false
```

### Cache Invalidation
```javascript
// After updating file, invalidate cache
await fetch('/cache/invalidate', {
  method: 'POST',
  headers: { 'x-api-key': ADMIN_API_KEY },
  body: JSON.stringify({
    type: 'file',
    key: 'photos/wedding.jpg'
  })
});
```

## Security

- **Credentials masking**: Sensitive data (API secrets) masked in cache
- **TTL expiration**: All cache entries auto-expire
- **Admin only**: Cache management requires admin permissions

## Configuration

```typescript
const cacheConfig = {
  ttl: {
    fileMetadata: 3600,    // 1 hour
    accounts: 1800,        // 30 minutes  
    apiKeys: 900,          // 15 minutes
    routingRules: 3600,    // 1 hour
  }
};
```

## Benefits

✅ **40x faster** file info requests
✅ **Reduced D1 usage** (more free tier quota)
✅ **Better UX** (faster response times)
✅ **Scalable** (handle more concurrent requests)
✅ **Cost effective** (KV reads are cheap)

## Monitoring

```bash
# Check cache performance
GET /cache/stats

# Response
{
  "provider": "Cloudflare KV",
  "ttl": {...},
  "note": "Detailed stats not available in KV"
}
```
