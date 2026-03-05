# Presigned URLs - Example Usage

## Single File Upload

### Generate Presigned URL

```bash
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload/presigned \
  -H "x-api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "filename": "photo.jpg",
    "contentType": "image/jpeg",
    "size": 2048576,
    "vendorId": "vendor-a",
    "folder": "weddings/2024"
  }'
```

## Batch Upload (Multiple Files)

### 1. Generate Batch Presigned URLs

```bash
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload/presigned/batch \
  -H "x-api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "files": [
      {
        "filename": "photo1.jpg",
        "contentType": "image/jpeg",
        "size": 2048576,
        "vendorId": "vendor-a",
        "folder": "weddings/2024"
      },
      {
        "filename": "photo2.jpg",
        "contentType": "image/jpeg",
        "size": 3145728,
        "vendorId": "vendor-a",
        "folder": "weddings/2024"
      }
    ]
  }'
```

**Response:**
```json
{
  "success": true,
  "total": 2,
  "presigned": [
    {
      "uploadUrl": "https://api.cloudinary.com/...",
      "fileId": "file_xxx1",
      "key": "weddings/2024/photo1.jpg",
      "provider": "cloudinary",
      "fields": {...}
    },
    {
      "uploadUrl": "https://api.cloudinary.com/...",
      "fileId": "file_xxx2",
      "key": "weddings/2024/photo2.jpg",
      "provider": "cloudinary",
      "fields": {...}
    }
  ]
}
```

### 2. Upload All Files (Parallel)

```javascript
// Upload semua file parallel ke storage
const uploadResults = await Promise.all(
  presignedData.presigned.map(async (presigned, index) => {
    const file = files[index];
    
    const formData = new FormData();
    formData.append('file', file);
    Object.entries(presigned.fields || {}).forEach(([k, v]) => 
      formData.append(k, v)
    );
    
    const response = await fetch(presigned.uploadUrl, {
      method: 'POST',
      body: formData
    });
    
    const result = await response.json();
    return {
      fileId: presigned.fileId,
      url: result.secure_url
    };
  })
);
```

### 3. Confirm Batch Upload

```bash
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload/confirm/batch \
  -H "x-api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "uploads": [
      {
        "fileId": "file_xxx1",
        "url": "https://res.cloudinary.com/.../photo1.jpg"
      },
      {
        "fileId": "file_xxx2",
        "url": "https://res.cloudinary.com/.../photo2.jpg"
      }
    ]
  }'
```

**Response:**
```json
{
  "success": true,
  "total": 2,
  "successful": 2,
  "failed": 0,
  "results": [
    { "fileId": "file_xxx1", "success": true },
    { "fileId": "file_xxx2", "success": true }
  ]
}
```

## Complete React Example (Batch Upload)

```typescript
async function batchUploadWithPresignedUrls(
  files: File[], 
  vendorId: string,
  onProgress?: (progress: number) => void
) {
  // 1. Generate presigned URLs untuk semua files
  const presignedResponse = await fetch('/upload/presigned/batch', {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      files: files.map(file => ({
        filename: file.name,
        contentType: file.type,
        size: file.size,
        vendorId,
        folder: 'uploads',
      })),
    }),
  });

  const { presigned } = await presignedResponse.json();

  // 2. Upload semua files parallel
  let completed = 0;
  const uploadResults = await Promise.all(
    presigned.map(async (presignedData: any, index: number) => {
      const file = files[index];
      
      const formData = new FormData();
      formData.append('file', file);
      
      if (presignedData.fields) {
        Object.entries(presignedData.fields).forEach(([key, value]) => {
          formData.append(key, value as string);
        });
      }

      const uploadResponse = await fetch(presignedData.uploadUrl, {
        method: 'POST',
        body: formData,
      });

      const uploadResult = await uploadResponse.json();
      
      completed++;
      onProgress?.(Math.round((completed / files.length) * 100));

      return {
        fileId: presignedData.fileId,
        url: uploadResult.secure_url || uploadResult.url,
      };
    })
  );

  // 3. Confirm semua uploads
  const confirmResponse = await fetch('/upload/confirm/batch', {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      uploads: uploadResults,
    }),
  });

  return await confirmResponse.json();
}

// Usage
const files = Array.from(fileInput.files);
const result = await batchUploadWithPresignedUrls(
  files, 
  'vendor-a',
  (progress) => console.log(`Upload progress: ${progress}%`)
);
```

## Benefits

✅ **No file size limit** - Upload files >100MB
✅ **Parallel upload** - All files upload simultaneously
✅ **Fast** - Direct to storage, no worker bottleneck
✅ **Scalable** - Support 100 files per batch
✅ **Progress tracking** - Monitor each file upload
✅ **Cheap** - No bandwidth usage on worker

**Response:**
```json
{
  "success": true,
  "presigned": {
    "uploadUrl": "https://api.cloudinary.com/v1_1/xxx/image/upload",
    "fileId": "file_1234567890_abc123",
    "key": "weddings/2024/photo.jpg",
    "provider": "cloudinary",
    "accountId": "acc_xxx",
    "expiresIn": 3600,
    "fields": {
      "api_key": "123456",
      "timestamp": "1234567890",
      "signature": "abc123...",
      "folder": "weddings/2024",
      "public_id": "photo"
    }
  },
  "instructions": {
    "method": "PUT",
    "headers": {
      "Content-Type": "image/jpeg"
    },
    "note": "After upload completes, call POST /upload/confirm with fileId"
  }
}
```

## Upload File Directly

### JavaScript/Browser
```javascript
const presignedData = response.presigned;

// For Cloudinary
const formData = new FormData();
formData.append('file', fileBlob);
Object.entries(presignedData.fields).forEach(([key, value]) => {
  formData.append(key, value);
});

const uploadResponse = await fetch(presignedData.uploadUrl, {
  method: 'POST',
  body: formData,
});

const result = await uploadResponse.json();
```

### For R2/Sufy (S3-compatible)
```javascript
const uploadResponse = await fetch(presignedData.uploadUrl, {
  method: 'PUT',
  headers: {
    'Content-Type': file.type,
  },
  body: fileBlob,
});
```

## Confirm Upload

```bash
curl -X POST https://storage-gateway.masipah1973.workers.dev/upload/confirm \
  -H "x-api-key: YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "fileId": "file_1234567890_abc123",
    "url": "https://res.cloudinary.com/xxx/image/upload/v123/photo.jpg"
  }'
```

**Response:**
```json
{
  "success": true,
  "message": "Upload confirmed",
  "fileId": "file_1234567890_abc123"
}
```

## Complete Example (React)

```typescript
async function uploadWithPresignedUrl(file: File, vendorId: string) {
  // 1. Get presigned URL
  const presignedResponse = await fetch('/upload/presigned', {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filename: file.name,
      contentType: file.type,
      size: file.size,
      vendorId,
      folder: 'uploads',
    }),
  });

  const { presigned } = await presignedResponse.json();

  // 2. Upload directly to storage
  const formData = new FormData();
  formData.append('file', file);
  
  if (presigned.fields) {
    // Cloudinary
    Object.entries(presigned.fields).forEach(([key, value]) => {
      formData.append(key, value as string);
    });
  }

  const uploadResponse = await fetch(presigned.uploadUrl, {
    method: presigned.provider === 'cloudinary' ? 'POST' : 'PUT',
    body: presigned.provider === 'cloudinary' ? formData : file,
    headers: presigned.provider !== 'cloudinary' ? {
      'Content-Type': file.type,
    } : undefined,
  });

  const uploadResult = await uploadResponse.json();

  // 3. Confirm upload
  await fetch('/upload/confirm', {
    method: 'POST',
    headers: {
      'x-api-key': API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fileId: presigned.fileId,
      url: uploadResult.secure_url || uploadResult.url,
    }),
  });

  return {
    fileId: presigned.fileId,
    url: uploadResult.secure_url || uploadResult.url,
  };
}
```

## Benefits

✅ **No file size limit** - Upload files >100MB directly to storage
✅ **Faster** - Direct upload, no worker bottleneck
✅ **Cheaper** - No bandwidth usage on worker
✅ **Scalable** - Worker only generates URLs, not processing files
