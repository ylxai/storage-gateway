/**
 * Example: Using Storage Gateway with AWS S3 SDK (Node.js)
 * 
 * Install dependencies:
 * npm install @aws-sdk/client-s3
 */

import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

// Configure S3 client to use Storage Gateway
const client = new S3Client({
  region: 'auto',
  endpoint: 'https://your-worker.your-subdomain.workers.dev',
  credentials: {
    accessKeyId: 'your_s3_access_key',
    secretAccessKey: 'your_s3_secret_key',
  },
  forcePathStyle: true, // Required for path-style URLs
});

// Example: Upload a file to 'images' bucket (routed to Cloudinary)
async function uploadImage() {
  const command = new PutObjectCommand({
    Bucket: 'images',
    Key: 'photos/example.jpg',
    Body: Buffer.from('...image data...'),
    ContentType: 'image/jpeg',
  });

  const result = await client.send(command);
  console.log('Uploaded:', result);
}

// Example: Upload a document to 'documents' bucket (routed to R2)
async function uploadDocument() {
  const command = new PutObjectCommand({
    Bucket: 'documents',
    Key: 'reports/q1-2024.pdf',
    Body: Buffer.from('...pdf data...'),
    ContentType: 'application/pdf',
  });

  const result = await client.send(command);
  console.log('Uploaded:', result);
}

// Example: Download a file
async function downloadFile() {
  const command = new GetObjectCommand({
    Bucket: 'documents',
    Key: 'reports/q1-2024.pdf',
  });

  const result = await client.send(command);
  const body = await result.Body?.transformToByteArray();
  console.log('Downloaded:', body?.length, 'bytes');
}

// Example: List files in a bucket
async function listFiles() {
  const command = new ListObjectsV2Command({
    Bucket: 'images',
    Prefix: 'photos/',
  });

  const result = await client.send(command);
  console.log('Files:', result.Contents?.map(obj => obj.Key));
}

// Example: Delete a file
async function deleteFile() {
  const command = new DeleteObjectCommand({
    Bucket: 'documents',
    Key: 'reports/old-report.pdf',
  });

  await client.send(command);
  console.log('Deleted');
}

// Run examples
async function main() {
  try {
    await uploadImage();
    await uploadDocument();
    await listFiles();
    await downloadFile();
    await deleteFile();
  } catch (error) {
    console.error('Error:', error);
  }
}

main();
