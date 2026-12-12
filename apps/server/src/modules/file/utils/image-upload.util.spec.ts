import { InvalidImageUploadError } from '@/modules/common/errors/errors';
import sharp from 'sharp';
import { imageLeaf, verifyImage } from './image-upload.util';

describe('Image uploads', () => {
  const fixture = () =>
    sharp({ create: { width: 4, height: 4, channels: 3, background: '#3399aa' } });
  it.each(['png', 'jpeg', 'gif', 'webp'] as const)('decodes %s images', async (format) => {
    const image = await fixture().toFormat(format).toBuffer();
    await expect(verifyImage(image, `image/${format}`)).resolves.toBeUndefined();
  });
  it('rejects a different type, invalid bytes and truncated raster data', async () => {
    const png = await fixture().png().toBuffer();
    await expect(verifyImage(png, 'image/jpeg')).rejects.toThrow(InvalidImageUploadError);
    await expect(verifyImage(png.subarray(0, 32), 'image/png')).rejects.toThrow(
      InvalidImageUploadError,
    );
    await expect(verifyImage(Buffer.from('<svg/>'), 'image/png')).rejects.toThrow(
      InvalidImageUploadError,
    );
    expect(() => imageLeaf('ICON', 'image/svg+xml', 50)).toThrow(InvalidImageUploadError);
  });
  it('applies per-purpose limits before signing or reading', () => {
    const mib = 1024 * 1024;
    expect(() => imageLeaf('ICON', 'image/png', 0)).toThrow(InvalidImageUploadError);
    expect(() => imageLeaf('PROJECT_LOGO', 'image/png', mib + 1)).toThrow(InvalidImageUploadError);
    expect(imageLeaf('THEME_IMAGE', 'image/jpeg', 2 * mib)).toBe('image.jpeg');
    expect(() => imageLeaf('USER_AVATAR', 'image/png', 2 * mib + 1)).toThrow(
      InvalidImageUploadError,
    );
    expect(imageLeaf('CONTENT_IMAGE', 'image/gif', 10 * mib)).toBe('image.gif');
    expect(() => imageLeaf('CONTENT_IMAGE', 'image/webp', 10 * mib + 1)).toThrow(
      InvalidImageUploadError,
    );
  });
});
