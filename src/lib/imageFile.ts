/**
 * Turns a picture the person chose into a small square PNG, centred and cropped.
 * Reads the file as a data: address because the site's security policy allows those for images and blocks blob: ones.
 */
export function squareImage(file: File, size: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Use PNG, JPG or WebP (SVG is not allowed).'));
    if (file.size > 10 * 1024 * 1024) return reject(new Error('That image is too large. Use one under 10 MB.'));
    const failed = () => reject(new Error('Could not read that image.'));
    const reader = new FileReader();
    reader.onerror = failed;
    reader.onload = () => {
      const img = new Image();
      img.onerror = failed;
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = size; c.height = size;
        const s = Math.min(img.width, img.height);
        c.getContext('2d')!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
        resolve(c.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
