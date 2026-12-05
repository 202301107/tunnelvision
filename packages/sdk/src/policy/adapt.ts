import type { PolicyState } from '../types.js';

/** How the app should shrink what it sends while a drop is near. */
export interface Adaptation {
  /** Gzip JSON bodies (CompressionStream). */
  compressJson: boolean;
  /** Re-encode images at this JPEG quality, or null to leave them alone. */
  imageQuality: number | null;
  /** Add this to the map tile zoom (-1 = one level coarser = about 4x fewer tile bytes). */
  tileZoomDelta: number;
  /** Hold back `whenever` items until the link is healthy again. */
  deferWhenever: boolean;
}

const NEUTRAL: Adaptation = {
  compressJson: false,
  imageQuality: null,
  tileZoomDelta: 0,
  deferWhenever: false,
};

const FRUGAL: Adaptation = {
  compressJson: true,
  imageQuality: 0.6,
  tileZoomDelta: -1,
  deferWhenever: true,
};

export const adaptationFor = (state: PolicyState): Adaptation =>
  state === 'PREPARE' || state === 'DARK' ? FRUGAL : NEUTRAL;

/** Gzip `text`. Returns null where CompressionStream is unavailable (caller sends it plain). */
export async function gzip(text: string): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Re-encode an image as JPEG at `quality` through a canvas. Returns the original blob when
 * canvas APIs are missing, the image cannot be decoded, or re-encoding would make it bigger.
 */
export async function downscaleImage(blob: Blob, quality = 0.6, maxDimension = 1600): Promise<Blob> {
  if (!blob.type.startsWith('image/') || typeof createImageBitmap === 'undefined') return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    let out: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
      out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } else if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h);
      out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    }
    bitmap.close();
    return out && out.size < blob.size ? out : blob;
  } catch {
    return blob;
  }
}
