/** Best-effort size in bytes of a request body, for upload-time shaping. Streams count as 0. */
export function estimateBodyBytes(body: BodyInit | null | undefined): number {
  if (body == null) return 0;
  if (typeof body === 'string') return new TextEncoder().encode(body).byteLength;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString()).byteLength;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    let total = 0;
    for (const [key, value] of body.entries()) {
      total += key.length + (typeof value === 'string' ? value.length : value.size);
    }
    return total;
  }
  return 0;
}
