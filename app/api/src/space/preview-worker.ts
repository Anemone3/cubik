import sharp from 'sharp';

import { readSafeFile, SafeOpenError } from './safe-open';

const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;
const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

type Variant = 'thumb' | 'medium';

sharp.cache(false);
sharp.concurrency(1);

function fail(code: string): never {
  process.send?.({ ok: false, code });
  process.exit(1);
}

async function main(): Promise<void> {
  const [root, path, variant, sizeText, modifiedText] = process.argv.slice(
    2,
  ) as [string, string, Variant, string, string];
  if (!['thumb', 'medium'].includes(variant)) fail('variant_invalid');
  const size = Number(sizeText);
  const modifiedAt = Number(modifiedText);
  if (!Number.isSafeInteger(size) || !Number.isSafeInteger(modifiedAt)) {
    fail('file_changed');
  }
  let input: Buffer;
  try {
    const opened = await readSafeFile(root, path, MAX_INPUT_BYTES);
    if (opened.size !== size || opened.modifiedAt !== modifiedAt) {
      fail('file_changed');
    }
    input = opened.bytes;
  } catch (error) {
    fail(error instanceof SafeOpenError ? error.code : 'file_changed');
  }

  const image = sharp(input, {
    animated: false,
    failOn: 'warning',
    limitInputPixels: MAX_INPUT_PIXELS,
  });
  const metadata = await image.metadata().catch((error: unknown) => {
    const text = error instanceof Error ? error.message : String(error);
    fail(
      /pixel limit|Input image exceeds pixel limit/i.test(text)
        ? 'preview_pixels_exceeded'
        : 'not_an_image',
    );
  });
  if (!metadata.format || !FORMATS.has(metadata.format)) fail('not_an_image');
  if (!metadata.width || !metadata.height) fail('not_an_image');
  if (metadata.width * metadata.height > MAX_INPUT_PIXELS) {
    fail('preview_pixels_exceeded');
  }
  const edge = variant === 'thumb' ? 256 : 1280;
  const output = await image
    .rotate()
    .resize({
      width: edge,
      height: edge,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: variant === 'thumb' ? 76 : 82 })
    .toBuffer({ resolveWithObject: true });
  process.send?.({
    ok: true,
    bytes: output.data,
    width: output.info.width,
    height: output.info.height,
  });
}

void main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  fail(
    /pixel limit|Input image exceeds pixel limit/i.test(text)
      ? 'preview_pixels_exceeded'
      : 'not_an_image',
  );
});
