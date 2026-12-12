import { InvalidImageUploadError } from '@/modules/common/errors/errors';
import type { FilePurpose } from '@prisma/client';
import sharp from 'sharp';
import { UPLOAD_POLICY } from '../constants/file-upload.constant';

const formats = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
]);

export function imageLeaf(purpose: FilePurpose, mimeType: string, size: number) {
  const format = formats.get(mimeType);
  if (
    !format ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > UPLOAD_POLICY[purpose].maxBytes
  ) {
    throw new InvalidImageUploadError();
  }
  return `image.${format}`;
}

// Reject active formats before handing any bytes to a decoder.
function rasterSignature(bytes: Buffer) {
  return (
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ||
    bytes.subarray(0, 4).equals(Buffer.from('GIF8')) ||
    (bytes.subarray(0, 4).equals(Buffer.from('RIFF')) &&
      bytes.subarray(8, 12).equals(Buffer.from('WEBP')))
  );
}

export async function verifyImage(bytes: Uint8Array, mimeType: string) {
  const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!rasterSignature(body)) throw new InvalidImageUploadError();
  try {
    // Bound total pixels across all frames, including animated GIF and WebP.
    const image = sharp(body, { animated: true, limitInputPixels: 40_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    if (metadata.format !== formats.get(mimeType)) throw new InvalidImageUploadError();
    // Decode the image to catch corrupted data beyond the header.
    await image.resize(1, 1, { fit: 'fill' }).raw().toBuffer();
  } catch {
    throw new InvalidImageUploadError();
  }
}
