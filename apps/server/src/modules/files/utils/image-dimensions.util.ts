import type { UploadImageMimeType } from '@usertour/constants';

export type ImageDimensions = { width: number; height: number };

type RasterImageType = Exclude<UploadImageMimeType, 'image/svg+xml'>;

const dimensions = (width: number, height: number): ImageDimensions | null =>
  width > 0 && height > 0 ? { width, height } : null;

// Signature, then the IHDR chunk: length, type, width, height. APNG frames
// must fit inside these.
const png = (bytes: Buffer) =>
  bytes.length >= 24 && bytes.toString('latin1', 12, 16) === 'IHDR'
    ? dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
    : null;

// The frame header (SOFn) follows the metadata segments; walk their lengths.
const jpeg = (bytes: Buffer) => {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      return offset + 9 <= bytes.length
        ? dimensions(bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5))
        : null;
    }
    if (marker === 0xda || marker === 0xd9) {
      return null;
    }
    const standalone = marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
    offset += standalone ? 2 : 2 + bytes.readUInt16BE(offset + 2);
  }
  return null;
};

// The logical screen, enlarged to the first frame as browsers do; later
// frames are clipped to it.
const gif = (bytes: Buffer) => {
  if (bytes.length < 13) {
    return null;
  }
  let width = bytes.readUInt16LE(6);
  let height = bytes.readUInt16LE(8);
  const flags = bytes[10];
  let offset = 13 + (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);
  while (offset < bytes.length) {
    if (bytes[offset] === 0x2c) {
      if (offset + 9 > bytes.length) {
        return null;
      }
      width = Math.max(width, bytes.readUInt16LE(offset + 1) + bytes.readUInt16LE(offset + 5));
      height = Math.max(height, bytes.readUInt16LE(offset + 3) + bytes.readUInt16LE(offset + 7));
      return dimensions(width, height);
    }
    if (bytes[offset] !== 0x21) {
      return null;
    }
    offset += 2;
    while (offset < bytes.length && bytes[offset] !== 0) {
      offset += bytes[offset] + 1;
    }
    offset += 1;
  }
  return null;
};

// The first chunk: VP8X carries the canvas animation frames must fit inside.
const webp = (bytes: Buffer) => {
  switch (bytes.length >= 25 && bytes.toString('latin1', 12, 16)) {
    case 'VP8X':
      return bytes.length >= 30
        ? dimensions(1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3))
        : null;
    case 'VP8L': {
      if (bytes[20] !== 0x2f) {
        return null;
      }
      const bits = bytes.readUInt32LE(21);
      return dimensions(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
    }
    case 'VP8 ':
      return bytes.length >= 30 && bytes.readUIntBE(23, 3) === 0x9d012a
        ? dimensions(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff)
        : null;
    default:
      return null;
  }
};

const PARSERS: Record<RasterImageType, (bytes: Buffer) => ImageDimensions | null> = {
  'image/png': png,
  'image/jpeg': jpeg,
  'image/gif': gif,
  'image/webp': webp,
};

/**
 * A raster image's size in pixels, read from its headers without decoding
 * it: for animations, the canvas each frame is drawn on. Null when `bytes`
 * (the file's first bytes) end before the headers do, or they're malformed.
 */
export const imageDimensions = (bytes: Buffer, mimeType: RasterImageType): ImageDimensions | null =>
  PARSERS[mimeType](bytes);
