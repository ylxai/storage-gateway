/**
 * Response Utilities
 * Helper functions for creating HTTP responses
 */

/**
 * Create JSON response
 */
export function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Create JSON error response
 */
export function jsonError(
  status: number,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return new Response(JSON.stringify({ success: false, error: message }), {
    status,
    headers,
  });
}
