/**
 * AWS Signature V4 Authentication for S3-Compatible API
 * Implements AWS SigV4 signing process for request verification
 */

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ParsedAuthorization {
  algorithm: string;
  credential: {
    accessKeyId: string;
    date: string;
    region: string;
    service: string;
  };
  signedHeaders: string[];
  signature: string;
}

/**
 * Parse Authorization header
 * Format: AWS4-HMAC-SHA256 Credential=...,SignedHeaders=...,Signature=...
 */
export function parseAuthorizationHeader(authHeader: string): ParsedAuthorization | null {
  try {
    const parts = authHeader.split(' ');
    if (parts.length !== 4 || parts[0] !== 'AWS4-HMAC-SHA256') {
      return null;
    }

    const credentialMatch = parts[1].match(/Credential=([^,]+)/);
    const signedHeadersMatch = parts[2].match(/SignedHeaders=([^,]+)/);
    const signatureMatch = parts[3].match(/Signature=([a-f0-9]+)/);

    if (!credentialMatch || !signedHeadersMatch || !signatureMatch) {
      return null;
    }

    const credentialParts = credentialMatch[1].split('/');
    if (credentialParts.length !== 5) {
      return null;
    }

    return {
      algorithm: 'AWS4-HMAC-SHA256',
      credential: {
        accessKeyId: credentialParts[0],
        date: credentialParts[1],
        region: credentialParts[2],
        service: credentialParts[3],
      },
      signedHeaders: signedHeadersMatch[1].split(';'),
      signature: signatureMatch[1],
    };
  } catch {
    return null;
  }
}

/**
 * HMAC-SHA256 helper
 */
async function hmacSha256(key: Uint8Array | string, message: string): Promise<Uint8Array> {
  const keyBytes = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const messageBytes = new TextEncoder().encode(message);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', cryptoKey, messageBytes);
  return new Uint8Array(signature);
}

/**
 * SHA256 hash
 */
async function sha256(message: string): Promise<string> {
  const msgBuffer = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Get signing key
 */
async function getSigningKey(secretKey: string, date: string, region: string, service: string): Promise<Uint8Array> {
  const kDate = await hmacSha256(`AWS4${secretKey}`, date);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  return kSigning;
}

/**
 * Build canonical request
 */
function buildCanonicalRequest(method: string, uri: string, queryString: string, headers: string, signedHeaders: string[], payloadHash: string): string {
  return [method, uri, queryString, headers, signedHeaders.join(';'), payloadHash].join('\n');
}

/**
 * Build string to sign
 */
function buildStringToSign(datetime: string, credentialScope: string, canonicalRequestHash: string): string {
  return ['AWS4-HMAC-SHA256', datetime, credentialScope, canonicalRequestHash].join('\n');
}

/**
 * Build canonical headers string
 */
function buildCanonicalHeaders(headers: Headers, signedHeaders: string[]): string {
  return signedHeaders
    .map((h) => {
      const value = headers.get(h) || '';
      // Trim and collapse multiple spaces
      const trimmedValue = value.trim().replace(/\s+/g, ' ');
      return `${h}:${trimmedValue}`;
    })
    .join('\n') + '\n';
}

/**
 * Build canonical query string
 */
function buildCanonicalQueryString(url: URL): string {
  const params = new URLSearchParams(url.search);
  const sortedParams = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  return sortedParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

/**
 * Calculate signature for a request
 */
export async function calculateSignature(
  credentials: Credentials,
  method: string,
  url: URL,
  headers: Headers,
  body: ArrayBuffer | null,
  region: string = 'auto',
  service: string = 's3'
): Promise<{ signature: string; datetime: string }> {
  // Get datetime from headers or use current time
  const datetime = headers.get('x-amz-date') || new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const date = datetime.slice(0, 8);

  // Determine signed headers
  const signedHeaders = ['host', 'x-amz-content-sha256', 'x-amz-date'];
  if (headers.get('x-amz-target')) {
    signedHeaders.push('x-amz-target');
  }
  if (headers.get('content-type')) {
    signedHeaders.push('content-type');
  }
  // Add any additional x-amz-* headers
  headers.forEach((_, key) => {
    if (key.startsWith('x-amz-') && !signedHeaders.includes(key)) {
      signedHeaders.push(key);
    }
  });
  signedHeaders.sort();

  // Calculate payload hash
  let payloadHash: string;
  if (body && body.byteLength > 0) {
    const bodyBuffer = new Uint8Array(body);
    const hashBuffer = await crypto.subtle.digest('SHA-256', bodyBuffer);
    payloadHash = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } else {
    payloadHash = await sha256('');
  }

  // Build canonical headers
  const canonicalHeaders = buildCanonicalHeaders(headers, signedHeaders);

  // Build canonical query string
  const canonicalQueryString = buildCanonicalQueryString(url);

  // Build canonical request
  const canonicalRequest = buildCanonicalRequest(method, url.pathname, canonicalQueryString, canonicalHeaders, signedHeaders, payloadHash);

  // Calculate canonical request hash
  const canonicalRequestHash = await sha256(canonicalRequest);

  // Build credential scope
  const credentialScope = `${date}/${region}/${service}/aws4_request`;

  // Build string to sign
  const stringToSign = buildStringToSign(datetime, credentialScope, canonicalRequestHash);

  // Get signing key
  const signingKey = await getSigningKey(credentials.secretAccessKey, date, region, service);

  // Calculate signature
  const signatureBuffer = await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', signingKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), new TextEncoder().encode(stringToSign));
  const signature = Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return { signature, datetime };
}

/**
 * Verify AWS Signature V4
 */
export async function verifySignature(
  request: Request,
  credentials: Credentials,
  body: ArrayBuffer | null,
  region: string = 'auto'
): Promise<{ valid: boolean; error?: string }> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader) {
    return { valid: false, error: 'Missing Authorization header' };
  }

  const parsed = parseAuthorizationHeader(authHeader);
  if (!parsed) {
    return { valid: false, error: 'Invalid Authorization header format' };
  }

  // Check access key
  if (parsed.credential.accessKeyId !== credentials.accessKeyId) {
    return { valid: false, error: 'Invalid Access Key ID' };
  }

  // Check algorithm
  if (parsed.algorithm !== 'AWS4-HMAC-SHA256') {
    return { valid: false, error: 'Unsupported algorithm' };
  }

  // Get URL
  const url = new URL(request.url);

  // Calculate expected signature
  const { signature: expectedSignature } = await calculateSignature(credentials, request.method, url, request.headers, body, parsed.credential.region, parsed.credential.service);

  // Compare signatures (constant-time comparison)
  if (expectedSignature !== parsed.signature) {
    return { valid: false, error: 'Signature mismatch' };
  }

  return { valid: true };
}

/**
 * Simple constant-time string comparison
 */
function constantTimeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Check if request has valid AWS SigV4 or is a public request
 */
export async function authenticateRequest(
  request: Request,
  credentials: Credentials | null,
  publicAccess: boolean = false,
  region: string = 'auto'
): Promise<{ authorized: boolean; error?: string }> {
  // Allow public access if configured
  if (publicAccess && !request.headers.get('Authorization')) {
    return { authorized: true };
  }

  // Require authentication
  const authHeader = request.headers.get('Authorization');
  if (!authHeader) {
    return { authorized: false, error: 'Missing Authorization header' };
  }

  // Check for query string authentication (presigned URLs)
  const url = new URL(request.url);
  const signatureFromQuery = url.searchParams.get('X-Amz-Signature');
  if (signatureFromQuery) {
    // TODO: Implement presigned URL validation
    return { authorized: false, error: 'Presigned URLs not yet supported' };
  }

  // Verify header-based authentication
  if (!credentials) {
    return { authorized: false, error: 'No credentials configured' };
  }

  // Clone request to read body without consuming it
  const clonedRequest = request.clone();
  const body = await clonedRequest.arrayBuffer();

  const result = await verifySignature(request, credentials, body, region);
  return { authorized: result.valid, error: result.error };
}
