import { InvalidFileReferenceError } from '@/modules/common/errors/errors';
import { ConfigService } from '@nestjs/config';
import { FileReferenceService } from './file-reference.service';

const domain = 'https://cdn.example/media';
const path = 'projects/owner/file/image.png';
const url = `${domain}/${path}`;
const file = { id: 'file', path, deletedAt: null };
const service = new FileReferenceService(new ConfigService({ aws: { s3: { domain } } }));
function setup() {
  const findMany = jest.fn().mockResolvedValue([file]);
  const db = { file: { findMany } };
  const normalize = (next: unknown, previous?: unknown) =>
    service.normalize(db as never, 'owner', next, previous);
  return { findMany, normalize };
}

describe('managed image references', () => {
  it('looks up one project-scoped batch across editor images, icons, logos and theme settings', async () => {
    const { findMany, normalize } = setup();
    const image = { type: 'image', url };
    const settings = {
      avatar: { url },
      resourceCenter: { logoUrl: url, headerBackground: { imageUrl: url } },
    };
    await normalize({ settings, steps: [{ data: [{ element: image }] }], data: { iconUrl: url } });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId: 'owner',
          project: { deletedAt: null },
          status: 'UPLOADED',
          path: { in: [path] },
        },
      }),
    );
    expect(image).toMatchObject({ fileId: file.id });
    expect(settings.avatar).toEqual({ url });
  });

  it('leaves inline, legacy, external and navigation URLs alone without database reads', async () => {
    const { findMany, normalize } = setup();
    const values = [
      'data:image/png;base64,abc',
      `${domain}/uuid/file.png`,
      'https://cdn.example.net/media/projects/x/f/image.png',
    ];
    const images = values.map((url) => ({
      type: 'image',
      url,
      link: { url: `${domain}/temporary/projects/x` },
    }));
    await normalize(images);
    expect(images.map((image) => image.url)).toEqual(values);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([
    { logoUrl: `${domain}/users/personal/f/image.png` },
    { avatar: { url: `${domain}/temporary/projects/owner/f/upload` } },
    { iconUrl: 'blob:https://example/test' },
    { imageUrl: `${domain}/%70rojects/owner/file/image.png` },
    { type: 'image', fileId: file.id, url: 'https://elsewhere.example/logo.png' },
  ])('refuses invalid slots %j', async (value) => {
    await expect(setup().normalize(value)).rejects.toBeInstanceOf(InvalidFileReferenceError);
  });

  it('does not allow an extra copy of a deleted image while editing a draft', async () => {
    const { findMany, normalize } = setup();
    findMany.mockResolvedValue([{ ...file, deletedAt: new Date() }]);
    const image = { type: 'image', url };
    await expect(normalize([image, { ...image }], [image])).rejects.toBeInstanceOf(
      InvalidFileReferenceError,
    );
    await expect(normalize({ iconUrl: url }, [image])).rejects.toBeInstanceOf(
      InvalidFileReferenceError,
    );
  });
});
