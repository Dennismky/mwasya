// EDIT HERE: the most the server accepts for one saved picture, in characters (it allows 200,000).
const MAX_SAVED = 190_000;

/** Opens a picture through a data: address, because the site's security policy allows those for images and blocks blob: ones. */
function openWithDataUrl(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => resolve(img);
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Shrinks any picture the browser can open, of any size, into a small square for a logo.
 * The whole picture stays visible, centred, with empty space around it if it isn't square.
 * Busy photos are saved as JPEG on white, so the result always fits what the server accepts.
 */
export async function squareImage(file: File, size: number): Promise<string> {
  try {
    let src: ImageBitmap | HTMLImageElement;
    try { src = await createImageBitmap(file); } catch { src = await openWithDataUrl(file); }
    if (!src.width || !src.height) throw new Error('empty image');
    // Sharp result: shrink in halving steps (one big jump makes soft, jagged edges), then draw at the final size.
    let cur: CanvasImageSource = src, cw = src.width, ch = src.height;
    while (Math.max(cw, ch) > size * 2) {
      const step = document.createElement('canvas');
      step.width = Math.round(cw / 2); step.height = Math.round(ch / 2);
      const sx = step.getContext('2d')!;
      sx.imageSmoothingQuality = 'high';
      sx.drawImage(cur, 0, 0, step.width, step.height);
      cur = step; cw = step.width; ch = step.height;
    }
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min(size / cw, size / ch);
    const w = cw * scale, h = ch * scale;
    ctx.drawImage(cur, (size - w) / 2, (size - h) / 2, w, h);
    if ('close' in src) src.close();
    // Keep it lossless (PNG) when it fits; otherwise high-quality WebP, which keeps transparency (no white box).
    const png = c.toDataURL('image/png');
    if (png.length <= MAX_SAVED) return png;
    for (const q of [0.95, 0.9, 0.85, 0.8]) {
      const webp = c.toDataURL('image/webp', q);
      if (webp.startsWith('data:image/webp') && webp.length <= MAX_SAVED) return webp;
    }
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.9);
  } catch {
    throw new Error("We couldn't open that picture. Save it as a JPG or PNG and try again.");
  }
}
