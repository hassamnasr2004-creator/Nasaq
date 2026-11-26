import {
  ColorTemperature,
  ExtractedColor,
  PatternComplexity,
} from '../types/wardrobe';

const MAX_IMAGE_DIMENSION = 900;
const JPEG_QUALITY = 0.84;

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return {
    h: Math.round(h) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function classifyMenswearColor(
  h: number,
  s: number,
  l: number
): {
  name: string;
  isNeutral: boolean;
  temperature: ColorTemperature;
  family: ExtractedColor['family'];
} {
  // True Neutrals (Black, White, Charcoal, Grey, Off-White)
  if (l <= 13) {
    return { name: 'أسود', isNeutral: true, temperature: 'neutral', family: 'black' };
  }
  if (l >= 91 && s <= 15) {
    return { name: 'أبيض صريح', isNeutral: true, temperature: 'neutral', family: 'white' };
  }
  if (s <= 11) {
    if (l <= 30) {
      return { name: 'رمادي فحمي', isNeutral: true, temperature: 'neutral', family: 'charcoal' };
    }
    if (l <= 72) {
      return { name: 'رمادي متوسط', isNeutral: true, temperature: 'neutral', family: 'grey' };
    }
    return { name: 'أوف وايت', isNeutral: true, temperature: 'neutral', family: 'white' };
  }

  // Earth / Warm Neutrals (Beige, Sand, Camel, Brown)
  if (h >= 18 && h <= 52) {
    if (l >= 76 && s <= 35) {
      return { name: 'كريمي فاتح', isNeutral: true, temperature: 'warm', family: 'beige' };
    }
    if (l >= 56 && s <= 46) {
      return { name: 'بيج رملي', isNeutral: true, temperature: 'warm', family: 'beige' };
    }
    if (l <= 34) {
      return { name: 'بني شوكولاتة', isNeutral: true, temperature: 'warm', family: 'brown' };
    }
    if (s <= 54 && l < 56) {
      return { name: 'جملي دافئ', isNeutral: true, temperature: 'warm', family: 'brown' };
    }
    if (h < 34) {
      return { name: 'برتقالي صدئ', isNeutral: false, temperature: 'warm', family: 'orange' };
    }
    return { name: 'أصفر خردلي', isNeutral: false, temperature: 'warm', family: 'yellow' };
  }

  // Blues: Navy, Denim, Light Blue, Royal Blue
  if (h >= 195 && h <= 250) {
    if (l <= 27) {
      return { name: 'كحلي داكن', isNeutral: true, temperature: 'cool', family: 'navy' };
    }
    if (l >= 70) {
      return { name: 'سماوي فاتح', isNeutral: false, temperature: 'cool', family: 'light_blue' };
    }
    if (s <= 45 && l >= 32 && l <= 60) {
      return { name: 'جينز أزرق', isNeutral: true, temperature: 'cool', family: 'denim' };
    }
    return { name: 'أزرق ملكي', isNeutral: false, temperature: 'cool', family: 'blue' };
  }

  // Olive & Greens
  if (h >= 53 && h <= 165) {
    if (h <= 110 && l <= 44 && s <= 48) {
      return { name: 'زيتي', isNeutral: true, temperature: 'warm', family: 'olive' };
    }
    if (h <= 76 && l > 44) {
      return { name: 'أصفر فاتح', isNeutral: false, temperature: 'warm', family: 'yellow' };
    }
    if (l <= 32) {
      return { name: 'أخضر غابات', isNeutral: false, temperature: 'cool', family: 'green' };
    }
    return { name: 'أخضر زمردي', isNeutral: false, temperature: 'cool', family: 'green' };
  }

  // Teal / Petrol
  if (h >= 166 && h < 195) {
    return { name: 'بترولي', isNeutral: false, temperature: 'cool', family: 'teal' };
  }

  // Purple
  if (h >= 251 && h <= 295) {
    return { name: 'بنفسجي داكن', isNeutral: false, temperature: 'cool', family: 'purple' };
  }

  // Burgundy, Pink, Red
  if (h >= 296 && h <= 345) {
    if (l <= 38) {
      return { name: 'عنابي داكن', isNeutral: false, temperature: 'warm', family: 'burgundy' };
    }
    return { name: 'وردي هادئ', isNeutral: false, temperature: 'warm', family: 'pink' };
  }

  if (l <= 36) {
    return { name: 'عنابي', isNeutral: false, temperature: 'warm', family: 'burgundy' };
  }
  if (l >= 72) {
    return { name: 'وردي فاتح', isNeutral: false, temperature: 'warm', family: 'pink' };
  }
  return { name: 'أحمر صريح', isNeutral: false, temperature: 'warm', family: 'red' };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('تعذر قراءة الصورة المختارة'));
    };
    img.src = objectUrl;
  });
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Corner-masked foreground garment analyzer:
 * 1. Samples 4 corner 6x6 patches to identify background color clusters.
 * 2. Masks out background-matching pixels so ONLY core garment pixels are analyzed.
 * 3. Extracts exact HSL, Color Temperature, Named Menswear Color, and Pattern Complexity
 *    (Solid vs Patterned/Striped) via foreground pixel luminance gradient & variance.
 */
function analyzeGarmentFromCanvas(img: HTMLImageElement): {
  color: ExtractedColor;
  pattern: PatternComplexity;
  textureVariance: number;
} {
  const size = 72;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (!ctx) {
    return {
      color: {
        r: 45,
        g: 49,
        b: 56,
        hex: '#2D3138',
        h: 218,
        s: 11,
        l: 20,
        name: 'رمادي فحمي',
        isNeutral: true,
        temperature: 'neutral',
        family: 'charcoal',
      },
      pattern: 'solid',
      textureVariance: 8,
    };
  }

  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  // Step 1: Sample 4 corner 6x6 patches as background references
  const cornerOrigins = [
    [0, 0],
    [size - 6, 0],
    [0, size - 6],
    [size - 6, size - 6],
  ];

  const bgSamples: { r: number; g: number; b: number }[] = [];
  for (const [cx, cy] of cornerOrigins) {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let dy = 0; dy < 6; dy++) {
      for (let dx = 0; dx < 6; dx++) {
        const idx = ((cy + dy) * size + (cx + dx)) * 4;
        if (data[idx + 3] > 200) {
          rSum += data[idx];
          gSum += data[idx + 1];
          bSum += data[idx + 2];
          count++;
        }
      }
    }
    if (count > 0) {
      bgSamples.push({ r: rSum / count, g: gSum / count, b: bSum / count });
    }
  }

  // Build foreground mask (1 = garment foreground, 0 = background)
  const fgMask = new Uint8Array(size * size);
  const lumGrid = new Float32Array(size * size);
  let fgPixelCount = 0;

  // Compute luminance for all pixels first
  for (let i = 0; i < size * size; i++) {
    const p = i * 4;
    lumGrid[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  const BG_DISTANCE_THRESHOLD = 38;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      if (data[p + 3] < 140) continue;

      // Focus inside elliptical garment ROI (ignore far border edges)
      const nx = (x - size / 2) / (size * 0.46);
      const ny = (y - size / 2) / (size * 0.46);
      if (nx * nx + ny * ny > 1.0) continue;

      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      let matchesBg = false;
      for (const bg of bgSamples) {
        if (colorDist(r, g, b, bg.r, bg.g, bg.b) < BG_DISTANCE_THRESHOLD) {
          matchesBg = true;
          break;
        }
      }

      if (!matchesBg) {
        fgMask[idx] = 1;
        fgPixelCount++;
      }
    }
  }

  // Fallback: if garment closely matches its own background (e.g. white shirt on white bed),
  // analyze the central 48% garment core directly
  const useCenterFallback = fgPixelCount < size * size * 0.08;
  if (useCenterFallback) {
    fgMask.fill(0);
    fgPixelCount = 0;
    const minCoord = Math.floor(size * 0.26);
    const maxCoord = Math.ceil(size * 0.74);
    for (let y = minCoord; y < maxCoord; y++) {
      for (let x = minCoord; x < maxCoord; x++) {
        const idx = y * size + x;
        if (data[idx * 4 + 3] >= 140) {
          fgMask[idx] = 1;
          fgPixelCount++;
        }
      }
    }
  }

  // Step 2: Dominant color extraction via 16-level quantized weighted buckets on foreground pixels
  interface Bucket {
    rSum: number;
    gSum: number;
    bSum: number;
    weight: number;
  }

  const buckets = new Map<string, Bucket>();
  let lumSum = 0;
  let lumSqSum = 0;
  let gradSum = 0;
  let gradPairs = 0;

  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      if (fgMask[idx] !== 1) continue;

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      const dx = (x - size / 2) / (size / 2);
      const dy = (y - size / 2) / (size / 2);
      const weight = Math.max(0.35, 1.25 - (dx * dx + dy * dy));

      const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
      const bkt = buckets.get(key);
      if (bkt) {
        bkt.rSum += r * weight;
        bkt.gSum += g * weight;
        bkt.bSum += b * weight;
        bkt.weight += weight;
      } else {
        buckets.set(key, { rSum: r * weight, gSum: g * weight, bSum: b * weight, weight });
      }

      // Luminance statistics for Pattern / Texture Complexity
      const lum = lumGrid[idx];
      lumSum += lum;
      lumSqSum += lum * lum;

      if (fgMask[idx + 1] === 1) {
        gradSum += Math.abs(lum - lumGrid[idx + 1]);
        gradPairs++;
      }
      if (fgMask[idx + size] === 1) {
        gradSum += Math.abs(lum - lumGrid[idx + size]);
        gradPairs++;
      }
    }
  }

  let best: Bucket | null = null;
  for (const bkt of buckets.values()) {
    if (!best || bkt.weight > best.weight) {
      best = bkt;
    }
  }

  const r = best && best.weight > 0 ? Math.round(best.rSum / best.weight) : 235;
  const g = best && best.weight > 0 ? Math.round(best.gSum / best.weight) : 235;
  const b = best && best.weight > 0 ? Math.round(best.bSum / best.weight) : 235;
  const hex = rgbToHex(r, g, b);
  const { h, s, l } = rgbToHsl(r, g, b);
  const meta = classifyMenswearColor(h, s, l);

  // Step 3: Compute Pattern Complexity from foreground luminance variance + local edge gradient
  let textureVariance = 10;
  if (fgPixelCount > 10 && gradPairs > 10) {
    const meanLum = lumSum / fgPixelCount;
    const variance = Math.max(0, lumSqSum / fgPixelCount - meanLum * meanLum);
    const stdDev = Math.sqrt(variance); // typically 6-18 for solids, 24-65+ for stripes/prints
    const avgLocalGrad = gradSum / gradPairs; // typically 3-10 for solids, 14-40+ for busy patterns
    // Combine local high-frequency edges (65%) + global luminance spread (35%)
    const combined = avgLocalGrad * 2.4 + stdDev * 0.7;
    textureVariance = Math.min(100, Math.round(combined));
  }

  // Threshold calibrated to distinguish natural cloth folds from stripes/checks/prints
  const pattern: PatternComplexity = textureVariance >= 42 ? 'patterned' : 'solid';

  return {
    color: {
      r,
      g,
      b,
      hex,
      h,
      s,
      l,
      name: meta.name,
      isNeutral: meta.isNeutral,
      temperature: meta.temperature,
      family: meta.family,
    },
    pattern,
    textureVariance,
  };
}

export interface AnalyzedUploadResult {
  imageDataUrl: string;
  color: ExtractedColor;
  pattern: PatternComplexity;
  textureVariance: number;
}

export async function processClothingImage(file: File): Promise<AnalyzedUploadResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح.');
  }

  const img = await loadImageElement(file);

  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height));
  const targetWidth = Math.max(1, Math.round(img.width * scale));
  const targetHeight = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر معالجة الصورة');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const imageDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const analysis = analyzeGarmentFromCanvas(img);

  return {
    imageDataUrl,
    color: analysis.color,
    pattern: analysis.pattern,
    textureVariance: analysis.textureVariance,
  };
}
