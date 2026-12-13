import { imageDimensions } from './image-dimensions.util';

const u16be = (value: number) => Buffer.from([value >> 8, value & 0xff]);
const u16le = (value: number) => Buffer.from([value & 0xff, value >> 8]);
const u24le = (value: number) => Buffer.from([value & 0xff, (value >> 8) & 0xff, value >> 16]);
const u32be = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const u32le = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};
const text = (value: string) => Buffer.from(value, 'latin1');

const png = (width: number, height: number) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    u32be(13),
    text('IHDR'),
    u32be(width),
    u32be(height),
    Buffer.from([8, 6, 0, 0, 0]),
    Buffer.alloc(4),
  ]);

const segment = (marker: number, body: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), u16be(body.length + 2), body]);

const jpeg = (width: number, height: number, metadataBytes = 16) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.concat([text('JFIF\0'), Buffer.alloc(9)])),
    segment(0xe1, Buffer.alloc(metadataBytes)),
    Buffer.from([0xff]), // fill byte
    segment(0xc2, Buffer.concat([Buffer.from([8]), u16be(height), u16be(width), Buffer.alloc(10)])),
    segment(0xda, Buffer.alloc(10)),
  ]);

const gif = (screen: [number, number], frame: [number, number, number, number]) =>
  Buffer.concat([
    text('GIF89a'),
    u16le(screen[0]),
    u16le(screen[1]),
    Buffer.from([0x80, 0, 0]), // a global color table of 2 colors
    Buffer.alloc(6),
    Buffer.from([0x21, 0xff, 3, 1, 2, 3, 2, 4, 5, 0]), // an extension of two sub-blocks
    Buffer.from([0x2c]),
    ...frame.map(u16le),
    Buffer.from([0]),
  ]);

const webp = (chunk: string, body: Buffer) =>
  Buffer.concat([
    text('RIFF'),
    u32le(4 + 8 + body.length),
    text('WEBP'),
    text(chunk),
    u32le(body.length),
    body,
  ]);

describe('imageDimensions', () => {
  it.each([
    ['PNG', 'image/png', png(640, 480)],
    ['JPEG', 'image/jpeg', jpeg(640, 480)],
    ['GIF', 'image/gif', gif([640, 480], [0, 0, 10, 10])],
    [
      'lossy WebP',
      'image/webp',
      webp(
        'VP8 ',
        Buffer.concat([Buffer.alloc(3), Buffer.from([0x9d, 0x01, 0x2a]), u16le(640), u16le(480)]),
      ),
    ],
    [
      'lossless WebP',
      'image/webp',
      webp('VP8L', Buffer.concat([Buffer.from([0x2f]), u32le(639 | (479 << 14))])),
    ],
    [
      'extended (animated) WebP',
      'image/webp',
      webp('VP8X', Buffer.concat([Buffer.alloc(4), u24le(639), u24le(479)])),
    ],
  ] as const)('reads a %s', (_, mimeType, bytes) => {
    expect(imageDimensions(bytes, mimeType)).toEqual({ width: 640, height: 480 });
  });

  it('reads a JPEG past metadata of any size', () => {
    expect(imageDimensions(jpeg(8000, 6000, 60_000), 'image/jpeg')).toEqual({
      width: 8000,
      height: 6000,
    });
  });

  it('grows a GIF to its first frame, as browsers do', () => {
    expect(imageDimensions(gif([1, 1], [10, 20, 30_000, 40_000]), 'image/gif')).toEqual({
      width: 30_010,
      height: 40_020,
    });
  });

  it('reports nothing when the bytes end before the dimensions', () => {
    const bytes = jpeg(640, 480, 60_000);
    expect(imageDimensions(bytes.subarray(0, 4096), 'image/jpeg')).toBeNull();
    expect(imageDimensions(gif([1, 1], [0, 0, 1, 1]).subarray(0, 20), 'image/gif')).toBeNull();
  });

  it.each([
    ['a PNG without its header chunk', 'image/png', png(1, 1).subarray(0, 12)],
    ['a PNG of no pixels', 'image/png', png(0, 480)],
    [
      'a JPEG whose scan starts before any frame header',
      'image/jpeg',
      Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0]),
    ],
    [
      'a JPEG with garbage between segments',
      'image/jpeg',
      Buffer.from([0xff, 0xd8, 0x00, 0xc0, 0, 2, 0, 0]),
    ],
    ['an unknown WebP chunk', 'image/webp', webp('ALPH', Buffer.alloc(10))],
  ] as const)('rejects %s', (_, mimeType, bytes) => {
    expect(imageDimensions(bytes, mimeType)).toBeNull();
  });
});
