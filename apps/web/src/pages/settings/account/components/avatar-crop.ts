import { AVATAR_CROP_SIZE } from '@usertour/constants';
import type { Area } from 'react-easy-crop';

export const clockwise = { 0: 90, 90: 180, 180: 270, 270: 0 } as const;
export type Rotation = keyof typeof clockwise;

// react-easy-crop reports coordinates in the rotated image. Map the square
// back to the original photo so we never allocate a full-size rotated canvas.
export const sourceCrop = (
  { x, y, width, height }: Area,
  rotation: Rotation,
  { naturalWidth, naturalHeight }: Pick<HTMLImageElement, 'naturalWidth' | 'naturalHeight'>,
): Area => {
  switch (rotation) {
    case 0:
      return { x, y, width, height };
    case 90:
      return { x: y, y: naturalHeight - x - width, width: height, height: width };
    case 180:
      return { x: naturalWidth - x - width, y: naturalHeight - y - height, width, height };
    case 270:
      return { x: naturalWidth - y - height, y: x, width: height, height: width };
  }
};

export const cropPhoto = (image: HTMLImageElement, area: Area, rotation: Rotation) => {
  const { x, y, width, height } = sourceCrop(area, rotation, image);
  // At high zoom the cropper can round a tiny selection down to zero pixels.
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) return null;

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_CROP_SIZE;
  canvas.height = AVATAR_CROP_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const half = AVATAR_CROP_SIZE / 2;
  context.imageSmoothingQuality = 'high';
  context.translate(half, half);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(image, x, y, width, height, -half, -half, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Crop failed'))), 'image/png');
  });
};
