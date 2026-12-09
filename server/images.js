import fs from 'fs';
import sharp from 'sharp';

const MAX_BYTES = 200 * 1024; // 200 KB target per image

// Keep big uploads from exhausting memory and don't cache decoded images between requests.
sharp.cache(false);

async function encode(sourcePath, maxEdge, quality) {
  return sharp(sourcePath, { failOn: 'none' })
    .rotate() // auto-orient from EXIF, metadata is stripped by default
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }) // transparent PNG/WebP → white, JPEG has no alpha
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

/**
 * Resize/compress an uploaded image to a JPEG at destPath.
 * Mirrors the former ImageMagick pipeline: auto-orient, fit inside 1920px, strip metadata,
 * lower quality from 85 in steps of 8 until ≤ 200 KB (floor 30), then fall back to 1600px @ q50.
 * destPath is always written as JPEG data, whatever its extension.
 */
export async function processWorkImage(sourcePath, destPath) {
  try {
    let quality = 85;
    let buffer = await encode(sourcePath, 1920, quality);

    while (buffer.length > MAX_BYTES && quality > 30) {
      quality = Math.max(30, quality - 8);
      buffer = await encode(sourcePath, 1920, quality);
    }

    if (buffer.length > MAX_BYTES) {
      const smaller = await encode(sourcePath, 1600, 50);
      if (smaller.length < buffer.length) buffer = smaller;
    }

    fs.writeFileSync(destPath, buffer);
    console.log(`🖼️  Processed image → ${destPath} (q${quality}, ${(buffer.length / 1024).toFixed(1)} KB)`);
    return { success: true };
  } catch (error) {
    console.error('Error processing work image:', error);
    return { success: false, error: error.message };
  }
}
