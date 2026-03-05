# Presigned Download URLs

## Overview

Presigned download URLs memungkinkan download langsung dari storage provider tanpa melalui worker, menghemat bandwidth dan menghilangkan egress fee (khususnya R2).

## Benefits

✅ **No egress fee** - R2 downloads gratis
✅ **Faster downloads** - Direct dari storage
✅ **Scalable** - Worker tidak handle file transfer
✅ **Secure** - URLs expire setelah waktu tertentu

## Endpoints

### Single File Download

```bash
# Generate presigned download URL
GET /download/presigned/{key}?expires=3600

# Example
curl -H "x-api-key: YOUR_KEY" \
  "https://storage-gateway.masipah1973.workers.dev/download/presigned/photos/wedding.jpg?expires=1800"
```

**Response:**
```json
{
  "success": true,
  "file": {
    "key": "photos/wedding.jpg",
    "filename": "wedding.jpg",
    "size": 2048576,
    "contentType": "image/jpeg",
    "provider": "r2"
  },
  "download": {
    "url": "https://xxx.r2.cloudflarestorage.com/photos/wedding.jpg?X-Amz-Algorithm=...",
    "expiresIn": 1800,
    "expiresAt": "2026-03-05T17:15:00.000Z",
    "method": "GET"
  },
  "note": "No egress fee for R2 downloads"
}
```

### Batch Downloads

```bash
# Generate multiple presigned download URLs
POST /download/batch/presigned
{
  "keys": [
    "photos/wedding1.jpg",
    "photos/wedding2.jpg", 
    "photos/wedding3.jpg"
  ],
  "expiresIn": 3600
}
```

**Response:**
```json
{
  "success": true,
  "total": 3,
  "successful": 3,
  "failed": 0,
  "downloads": [
    {
      "key": "photos/wedding1.jpg",
      "success": true,
      "file": {
        "filename": "wedding1.jpg",
        "size": 2048576,
        "contentType": "image/jpeg",
        "provider": "r2"
      },
      "download": {
        "url": "https://xxx.r2.cloudflarestorage.com/...",
        "expiresIn": 3600,
        "expiresAt": "2026-03-05T17:45:00.000Z"
      }
    }
  ],
  "expiresIn": 3600
}
```

## Provider Support

| Provider | Support | Method | Notes |
|----------|---------|--------|-------|
| **R2** | ✅ | AWS Signature V4 | No egress fee |
| **Sufy** | ✅ | S3-compatible | Standard S3 pricing |
| **Cloudinary** | ✅ | Direct URL | Uses fl_attachment parameter |

## Usage Examples

### JavaScript Client
```javascript
// Get presigned download URL
async function getDownloadUrl(fileKey, expiresIn = 3600) {
  const response = await fetch(`/download/presigned/${fileKey}?expires=${expiresIn}`, {
    headers: { 'x-api-key': API_KEY }
  });
  
  const { download } = await response.json();
  return download.url;
}

// Download file directly
const downloadUrl = await getDownloadUrl('photos/wedding.jpg');
window.open(downloadUrl, '_blank'); // Opens download
```

### React Component
```jsx
function DownloadButton({ fileKey, filename }) {
  const [downloading, setDownloading] = useState(false);
  
  const handleDownload = async () => {
    setDownloading(true);
    try {
      const response = await fetch(`/download/presigned/${fileKey}`, {
        headers: { 'x-api-key': API_KEY }
      });
      
      const { download } = await response.json();
      
      // Create download link
      const link = document.createElement('a');
      link.href = download.url;
      link.download = filename;
      link.click();
    } finally {
      setDownloading(false);
    }
  };
  
  return (
    <button onClick={handleDownload} disabled={downloading}>
      {downloading ? 'Generating...' : 'Download'}
    </button>
  );
}
```

### Batch Download
```javascript
async function downloadMultipleFiles(fileKeys) {
  const response = await fetch('/download/batch/presigned', {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      keys: fileKeys,
      expiresIn: 1800 // 30 minutes
    })
  });
  
  const { downloads } = await response.json();
  
  // Download all files
  downloads.forEach(({ file, download }) => {
    if (download) {
      const link = document.createElement('a');
      link.href = download.url;
      link.download = file.filename;
      link.click();
    }
  });
}
```

## Security

- **Expiration**: URLs expire after specified time (default: 1 hour)
- **Authentication**: Requires valid API key to generate URLs
- **Provider-specific**: Uses each provider's native security
- **No worker bypass**: URLs are provider-signed, can't be forged

## Cost Savings

### R2 Downloads (No Egress Fee)
```
Traditional: Client → Worker → R2 → Worker → Client
Cost: $0.36/TB egress + worker bandwidth

Presigned: Client → R2 → Client  
Cost: $0 egress ✅
```

### Performance
```
Traditional: 2 hops (worker bottleneck)
Presigned: Direct download (faster)
```

## Error Handling

```json
// File not found
{
  "success": false,
  "error": "File not found"
}

// Unsupported provider
{
  "success": false, 
  "error": "Presigned download not supported for provider: xyz"
}

// Batch with some failures
{
  "success": false,
  "total": 3,
  "successful": 2,
  "failed": 1,
  "downloads": [
    { "key": "file1.jpg", "success": true, "download": {...} },
    { "key": "file2.jpg", "success": true, "download": {...} },
    { "key": "missing.jpg", "success": false, "error": "File not found" }
  ]
}
```
