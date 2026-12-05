/** The proof photo every Lab run uploads: a synthetic JPEG of about 300 KB, identical for both sides. */
export const PHOTO_TARGET_BYTES = 300 * 1000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const encode = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))), 'image/jpeg', quality)
  );

let memo: Promise<File> | undefined;

/**
 * Paint a seeded gradient-plus-noise image and search the JPEG quality until the file is within 2%
 * of 300 KB. The same pixels and quality give the same bytes, so every run (and both sides within
 * it) uploads exactly the same photo.
 */
export function makeProofPhoto(targetBytes = PHOTO_TARGET_BYTES): Promise<File> {
  memo ??= (async () => {
    const w = 1024;
    const h = 768;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas is not available');

    const img = ctx.createImageData(w, h);
    const rand = mulberry32(7);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const n = (rand() - 0.5) * 70;
        img.data[i] = 90 + (x / w) * 120 + n;
        img.data[i + 1] = 110 + (y / h) * 100 + n;
        img.data[i + 2] = 140 + Math.sin((x + y) / 60) * 50 + n;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    let lo = 0.05;
    let hi = 1;
    let best = await encode(canvas, hi);
    if (best.size > targetBytes) {
      for (let i = 0; i < 12; i++) {
        const q = (lo + hi) / 2;
        const blob = await encode(canvas, q);
        best = blob;
        if (Math.abs(blob.size - targetBytes) / targetBytes < 0.02) break;
        if (blob.size > targetBytes) hi = q;
        else lo = q;
      }
    }
    return new File([best], 'proof.jpg', { type: 'image/jpeg' });
  })();
  return memo;
}
