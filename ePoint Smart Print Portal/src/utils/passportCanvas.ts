import type { PassportBgColor, PassportEditParams } from '../types';

const BG_CSS_COLOR: Record<Exclude<PassportBgColor, 'none'>, string> = {
  white: '#ffffff',
  blue: '#1b66d1',
};

const imageCache = new Map<string, Promise<HTMLImageElement>>();

export function loadHtmlImageCached(dataUrl: string): Promise<HTMLImageElement> {
  const existing = imageCache.get(dataUrl);
  if (existing) return existing;

  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageCache.delete(dataUrl);
      reject(new Error('Failed to decode preview image.'));
    };
    img.src = dataUrl;
  });

  // Cap cache size to avoid retaining unbounded memory on huge multi-photo sessions
  if (imageCache.size > 80) {
    const firstKey = imageCache.keys().next().value;
    if (firstKey) imageCache.delete(firstKey);
  }
  imageCache.set(dataUrl, p);
  return p;
}

export function evictCachedImage(dataUrl: string): void {
  imageCache.delete(dataUrl);
}

/**
 * Applies rotation (clockwise degrees) and flips to produce the transformed source canvas.
 * Matches sharp.rotate(normRot).flop().flip() order in electron/services/passportService.ts.
 */
export function buildTransformedCanvas(
  img: HTMLImageElement,
  rotation: number,
  flipH: boolean,
  flipV: boolean,
  bgColor: PassportBgColor
): HTMLCanvasElement {
  const normRot = ((Math.round(rotation) % 360) + 360) % 360;
  const rad = (normRot * Math.PI) / 180;
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const txW = Math.max(1, Math.round(natW * cos + natH * sin));
  const txH = Math.max(1, Math.round(natW * sin + natH * cos));

  const c = document.createElement('canvas');
  c.width = txW;
  c.height = txH;
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (normRot % 90 !== 0 && bgColor !== 'none') {
    ctx.fillStyle = BG_CSS_COLOR[bgColor];
    ctx.fillRect(0, 0, txW, txH);
  }

  ctx.save();
  ctx.translate(txW / 2, txH / 2);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.rotate(rad);
  ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
  ctx.restore();

  return c;
}

/**
 * Matches resolveCropRegionPx in electron/services/passportService.ts pixel-for-pixel.
 */
export function resolveCropRegion(
  txW: number,
  txH: number,
  targetAspect: number,
  edit: PassportEditParams
): { left: number; top: number; width: number; height: number } {
  if (edit.hasCustomCrop && edit.cropW > 0.01 && edit.cropH > 0.01) {
    let left = Math.round(Math.max(0, Math.min(1, edit.cropX)) * txW);
    let top = Math.round(Math.max(0, Math.min(1, edit.cropY)) * txH);
    let width = Math.round(Math.max(0.01, Math.min(1, edit.cropW)) * txW);
    let height = Math.round(Math.max(0.01, Math.min(1, edit.cropH)) * txH);
    if (left + width > txW) width = txW - left;
    if (top + height > txH) height = txH - top;
    width = Math.max(1, width);
    height = Math.max(1, height);
    left = Math.max(0, Math.min(txW - width, left));
    top = Math.max(0, Math.min(txH - height, top));
    return { left, top, width, height };
  }

  const srcAspect = txW / Math.max(1, txH);
  let baseW = txW;
  let baseH = txH;
  if (srcAspect > targetAspect) {
    baseW = txH * targetAspect;
  } else {
    baseH = txW / targetAspect;
  }

  const zoom = Math.max(0.5, Math.min(4, Number.isFinite(edit.zoom) ? edit.zoom : 1));
  const effZoom = Math.max(1, zoom);
  const cropW = Math.max(1, Math.round(Math.min(txW, baseW / effZoom)));
  const cropH = Math.max(1, Math.round(Math.min(txH, baseH / effZoom)));
  const left = Math.max(0, Math.round((txW - cropW) / 2));
  const top = Math.max(0, Math.round((txH - cropH) / 2));
  return {
    left: Math.min(txW - cropW, left),
    top: Math.min(txH - cropH, top),
    width: cropW,
    height: cropH,
  };
}

/**
 * Renders the non-destructive edited photo into a canvas at (outW, outH),
 * matching the exact pixel pipeline used by the Electron backend for PDF, JPG Sheet, Single JPG, PAN JPG, and Direct Print.
 */
export function renderEditedPhotoCanvas(
  img: HTMLImageElement,
  targetWmm: number,
  targetHmm: number,
  edit: PassportEditParams,
  outW: number,
  outH: number,
  rotate90ForSlot = false
): HTMLCanvasElement {
  const transformed = buildTransformedCanvas(img, edit.rotation, edit.flipH, edit.flipV, edit.bgColor);
  const region = resolveCropRegion(
    transformed.width,
    transformed.height,
    targetWmm / Math.max(0.1, targetHmm),
    edit
  );

  const work = document.createElement('canvas');
  work.width = Math.max(1, Math.round(outW));
  work.height = Math.max(1, Math.round(outH));
  const ctx = work.getContext('2d');
  if (!ctx) return work;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, work.width, work.height);
  ctx.drawImage(
    transformed,
    region.left,
    region.top,
    region.width,
    region.height,
    0,
    0,
    work.width,
    work.height
  );

  const bright = Math.max(-100, Math.min(100, edit.brightness || 0));
  const cont = Math.max(-100, Math.min(100, edit.contrast || 0));

  if (bright !== 0 || cont !== 0) {
    const imgData = ctx.getImageData(0, 0, work.width, work.height);
    const d = imgData.data;
    const f = cont !== 0 ? (259 * (cont + 255)) / (255 * (259 - cont)) : 1;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i];
      let g = d[i + 1];
      let b = d[i + 2];
      if (bright !== 0) {
        r = Math.min(255, Math.max(0, r + bright));
        g = Math.min(255, Math.max(0, g + bright));
        b = Math.min(255, Math.max(0, b + bright));
      }
      if (cont !== 0) {
        r = Math.min(255, Math.max(0, f * (r - 128) + 128));
        g = Math.min(255, Math.max(0, f * (g - 128) + 128));
        b = Math.min(255, Math.max(0, f * (b - 128) + 128));
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // Fill background behind transparent pixels (matches destination-over behavior of original editor)
  const bgCss = edit.bgColor === 'none' ? '#ffffff' : BG_CSS_COLOR[edit.bgColor];
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = bgCss;
  ctx.fillRect(0, 0, work.width, work.height);
  ctx.globalCompositeOperation = 'source-over';

  if (!rotate90ForSlot) return work;

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = work.height;
  rotCanvas.height = work.width;
  const rctx = rotCanvas.getContext('2d');
  if (!rctx) return work;
  rctx.imageSmoothingEnabled = true;
  rctx.imageSmoothingQuality = 'high';
  rctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
  rctx.rotate(Math.PI / 2);
  rctx.drawImage(work, -work.width / 2, -work.height / 2);
  return rotCanvas;
}
