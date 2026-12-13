import type { Config } from '@/modules/common/types/config.type';

import { storageConfigProblems } from './storage-config-problems.util';

const s3Config = (overrides: Partial<Config['storage']['s3']> = {}) => ({
  region: 'us-east-1',
  endpoint: '',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
  bucket: 'bucket',
  forcePathStyle: false,
  presignedUrlBase: '',
  ...overrides,
});

const storage = (overrides: Partial<Config['storage']> = {}): Config['storage'] => ({
  type: 's3',
  typeForced: false,
  publicUrl: 'https://assets.example.com',
  legacyBackfill: 'auto',
  legacyPublicUrls: [],
  localPath: '/data/storage',
  s3: s3Config(),
  ...overrides,
});

describe('storageConfigProblems', () => {
  it('finds nothing wrong with a complete S3 setup', () => {
    expect(storageConfigProblems(storage())).toEqual([]);
  });

  it('lets S3 use the default credential chain when no key pair is set', () => {
    expect(
      storageConfigProblems(storage({ s3: s3Config({ accessKeyId: '', secretAccessKey: '' }) })),
    ).toEqual([]);
  });

  it('names every missing S3 setting', () => {
    const problems = storageConfigProblems(
      storage({ publicUrl: '', s3: s3Config({ bucket: '', region: '', secretAccessKey: '' }) }),
    );
    expect(problems).toHaveLength(4);
    expect(problems.join('\n')).toMatch(/STORAGE_S3_BUCKET/);
    expect(problems.join('\n')).toMatch(/STORAGE_S3_REGION/);
    expect(problems.join('\n')).toMatch(/STORAGE_PUBLIC_URL/);
    expect(problems.join('\n')).toMatch(/must be set together/);
  });

  it('rejects URLs without an http(s) scheme', () => {
    const problems = storageConfigProblems(
      storage({
        // A bare host — the mistake the old "domain" name invited.
        publicUrl: 'assets.example.com',
        s3: s3Config({ endpoint: 'minio:9000', presignedUrlBase: 'ftp://files.example.com' }),
      }),
    );
    expect(problems).toHaveLength(3);
  });

  it('needs nothing for the local driver, and ignores the S3 settings', () => {
    expect(
      storageConfigProblems(
        storage({ type: 'local', publicUrl: '', s3: s3Config({ bucket: '' }) }),
      ),
    ).toEqual([]);
  });

  it('still checks a public URL set for the local driver', () => {
    expect(storageConfigProblems(storage({ type: 'local', publicUrl: 'cdn.example.com' }))).toEqual(
      [expect.stringMatching(/STORAGE_PUBLIC_URL/)],
    );
  });
});
