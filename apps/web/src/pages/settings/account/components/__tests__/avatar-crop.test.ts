import { clockwise, cropPhoto, type Rotation, sourceCrop } from '../avatar-crop';

describe('profile photo crop', () => {
  const photo = { naturalWidth: 900, naturalHeight: 600 };
  const square = { width: 200, height: 200 };

  it.each([
    [0, 100, 50],
    [90, 350, 100],
    [180, 600, 350],
    [270, 50, 600],
  ] as const)('keeps the same off-center selection at %i degrees', (rotation, x, y) => {
    expect(sourceCrop({ x, y, ...square }, rotation, photo)).toEqual({ x: 100, y: 50, ...square });
  });

  it('maps the edge of a rotated portrait back to the original without padding', () => {
    const portrait = { naturalWidth: 500, naturalHeight: 800 };
    expect(sourceCrop({ x: 600, y: 300, ...square }, 90, portrait)).toEqual({
      x: 300,
      y: 0,
      ...square,
    });
  });

  it('returns to the original orientation after four turns', () => {
    let angle: Rotation = 0;
    for (let i = 0; i < 4; i++) angle = clockwise[angle];
    expect(angle).toBe(0);
  });

  it.each([
    [0, 0],
    [1, 0],
    [0, 1],
    [Number.NaN, 1],
  ])('rejects a %i by %i crop before drawing a transparent canvas', (width, height) => {
    const image = { naturalWidth: 1, naturalHeight: 1 } as HTMLImageElement;
    expect(cropPhoto(image, { x: 0, y: 0, width, height }, 90)).toBeNull();
  });
});
