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
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min(size / src.width, size / src.height);
    const w = src.width * scale, h = src.height * scale;
    ctx.drawImage(src, (size - w) / 2, (size - h) / 2, w, h);
    if ('close' in src) src.close();
    const png = c.toDataURL('image/png');
    if (png.length <= MAX_SAVED) return png;
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.85);
  } catch {
    throw new Error("We couldn't open that picture. Save it as a JPG or PNG and try again.");
  }
}
