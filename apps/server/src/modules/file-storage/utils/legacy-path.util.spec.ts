import { isLegacyKey, legacyStorage, legacyReference } from './legacy-path.util';

const domain = 'https://cdn.example/media/';
const uuid = 'dc538b5e-c783-45cb-8789-a65ee4028238';
const settings = {
  domain,
  region: 'test',
  bucket: 'ours',
  forcePathStyle: false,
  managedUploadsEnabled: false,
  endpoint: '',
  accessKeyId: 'test',
  secretAccessKey: 'test',
};
const { base, id } = legacyStorage(settings);

describe('legacy object identification', () => {
  it('handles both raw and URL-encoded filenames with an exact CDN base', () => {
    const path = `${uuid}/a + b ü.png`;
    expect(legacyReference(`${domain}x/%2e%2e/${path}`, base)?.ambiguous).toBe(true);
    expect(legacyReference(domain + path, base)).toEqual({ path, ambiguous: false });
    expect(legacyReference(`${domain}${uuid}/a%20%2B%20b%20%C3%BC.png`, base)).toEqual({
      path,
      ambiguous: false,
    });
    expect(legacyReference(`${domain}${path}?v=2`, base)).toEqual({ path, ambiguous: true });
    expect(legacyReference(`${domain}${path}#view`, base)).toEqual({ path, ambiguous: true });
    expect(legacyReference(`${domain}${uuid}%2Fimage.png`, base)?.ambiguous).toBe(true);
  });
  it.each([
    'https://cdn.example.other/media/',
    'http://cdn.example/media/',
    'https://cdn.example/media2/',
    '//cdn.example/media/',
    'data:image/png,',
    'https://example.org/?src=',
  ])('excludes external and inline sources %s', (origin) => {
    expect(legacyReference(`${origin}${uuid}/test.png`, base)).toBeUndefined();
  });
  it.each([
    'projects/p/a.png',
    'users/u/image',
    'temporary/projects/p/x/upload',
    `${uuid}/dir/a`,
    `${uuid}/..`,
    `${uuid}/%2f.png`,
    `${uuid}/x\\y`,
    `${uuid}/x\n`,
    'a/b',
  ])('excludes unsafe key %s', (key) => {
    expect(isLegacyKey(key)).toBe(false);
  });
  it('binds the installation to its storage config, independent of credential rotation', () => {
    expect(
      legacyStorage({ ...settings, domain: domain.slice(0, -1), accessKeyId: 'other' }).id,
    ).toBe(id);
    expect(legacyStorage({ ...settings, bucket: 'another' }).id).not.toBe(id);
    expect(legacyStorage({ ...settings, endpoint: 'https://elsewhere.example' }).id).not.toBe(id);
  });
});
