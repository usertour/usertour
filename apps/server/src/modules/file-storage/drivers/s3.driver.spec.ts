import {
  ParamsError,
  S3ConfigNotSetError,
  UploadUnavailableError,
} from '@/modules/common/errors/errors';
import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { S3Driver } from './s3.driver';

const settings = {
  region: 'us-east-1',
  endpoint: 'https://storage.example.com',
  bucket: 'assets',
  accessKeyId: 'test',
  secretAccessKey: 'test',
};

const prefix = 'projects/p1/';
const key = `${prefix}f1/image.png`;

describe('S3Driver', () => {
  let driver: S3Driver;
  const send = jest.fn();

  beforeEach(() => {
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(send.mockReset());
    driver = new S3Driver(new ConfigService({ aws: { s3: settings } }));
  });

  afterEach(() => {
    driver.onModuleDestroy();
    jest.restoreAllMocks();
  });

  describe('reviewed legacy objects', () => {
    const legacy = 'dc538b5e-c783-45cb-8789-a65ee4028238/icon.png';
    const etag = '"pinned"';
    const neighbor = { Key: `${legacy}.bak`, VersionId: 'other', IsLatest: true };
    const current = { Key: legacy, VersionId: 'v2', ETag: etag, IsLatest: true };

    it('requires an exact key and IfMatch on an unversioned bucket', async () => {
      send
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({ Contents: [{ Key: legacy, ETag: etag }] })
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({ Contents: [neighbor] });
      await driver.deleteLegacyFile(legacy, etag);
      expect(send.mock.calls[2][0].input).toEqual({ Bucket: 'assets', Key: legacy, IfMatch: etag });
      expect(send).toHaveBeenCalledTimes(4);
    });

    it('never deletes the next key after a retry and rejects managed paths', async () => {
      send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Contents: [neighbor] });
      await driver.deleteLegacyFile(legacy, etag);
      await expect(driver.deleteLegacyFile(key, etag)).rejects.toBeInstanceOf(ParamsError);
      await expect(driver.deleteLegacyFile(legacy, '*')).rejects.toBeInstanceOf(ParamsError);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it.each(['Enabled', 'Suspended'])(
      'drains versions and markers before the pinned version (%s)',
      async (Status) => {
        const older = { Key: legacy, VersionId: 'v1', IsLatest: false };
        const marker = { Key: legacy, VersionId: 'm1', IsLatest: false };
        send
          .mockResolvedValueOnce({ Status })
          .mockResolvedValueOnce({
            Versions: [current, older, neighbor],
            DeleteMarkers: [marker],
            IsTruncated: true,
          })
          .mockResolvedValueOnce({})
          .mockResolvedValueOnce({ Versions: [current, neighbor] })
          .mockResolvedValueOnce({})
          .mockResolvedValueOnce({ Versions: [neighbor] });
        await driver.deleteLegacyFile(legacy, etag);
        expect(send.mock.calls[2][0].input.Delete.Objects).toEqual([
          { Key: legacy, VersionId: 'v1' },
          { Key: legacy, VersionId: 'm1' },
        ]);
        expect(send.mock.calls[4][0].input.Delete.Objects).toEqual([
          { Key: legacy, VersionId: 'v2' },
        ]);
        expect(send).toHaveBeenCalledTimes(6);
      },
    );

    it('keeps a current delete marker until the underlying bytes are gone', async () => {
      const marker = { Key: legacy, VersionId: 'm2', IsLatest: true };
      send
        .mockResolvedValueOnce({ Status: 'Enabled' })
        .mockResolvedValueOnce({
          Versions: [{ ...current, IsLatest: false }],
          DeleteMarkers: [marker],
        })
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({ DeleteMarkers: [marker] })
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({});
      await driver.deleteLegacyFile(legacy, etag);
      expect(send.mock.calls[2][0].input.Delete.Objects).toEqual([
        { Key: legacy, VersionId: 'v2' },
      ]);
      expect(send.mock.calls[4][0].input.Delete.Objects).toEqual([
        { Key: legacy, VersionId: 'm2' },
      ]);
    });

    it('fails on a replaced version or a partial storage error', async () => {
      send
        .mockResolvedValueOnce({ Status: 'Enabled' })
        .mockResolvedValueOnce({ Versions: [current] });
      await expect(driver.deleteLegacyFile(legacy, '"different"')).rejects.toThrow('changed');
      send
        .mockResolvedValueOnce({ Status: 'Enabled' })
        .mockResolvedValueOnce({ Versions: [current] })
        .mockResolvedValueOnce({ Errors: [{ Key: legacy, Code: 'AccessDenied' }] });
      await expect(driver.deleteLegacyFile(legacy, etag)).rejects.toThrow('rejected');
    });
  });

  it('requires storage only when used', async () => {
    const unconfigured = new S3Driver(new ConfigService({ aws: { s3: {} } }));
    await expect(unconfigured.signUpload(key, 60)).rejects.toBeInstanceOf(S3ConfigNotSetError);
  });

  it('defaults to virtual-hosted URLs', async () => {
    const url = new URL(await driver.signUpload(key, 300));
    expect(url.hostname).toBe('assets.storage.example.com');
    expect(url.pathname).toBe(`/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.has('x-amz-checksum-crc32')).toBe(false);
  });

  it('pins both reads and promotion to the inspected object', async () => {
    const source = 'temporary/projects/p1/f1/upload';
    const etag = '"original"';
    send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => Uint8Array.of(42) } });
    expect(await driver.read(source, etag, 128)).toEqual(Uint8Array.of(42));
    expect(send.mock.calls[0][0].input).toMatchObject({ IfMatch: etag, Range: 'bytes=0-127' });
    send.mockResolvedValueOnce({});
    await driver.copy(source, key, etag, 'image/png');
    expect(send.mock.calls[1][0]).toBeInstanceOf(CopyObjectCommand);
    expect(send.mock.calls[1][0].input).toMatchObject({
      CopySource: `assets/${source}`,
      CopySourceIfMatch: etag,
      MetadataDirective: 'REPLACE',
      ContentType: 'image/png',
      Key: key,
    });
    await expect(driver.copy(source, key, '*', 'image/png')).rejects.toBeInstanceOf(ParamsError);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('maps missing or replaced temporary uploads to the same retry outcome', async () => {
    send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 404 } });
    await expect(driver.stat(key)).rejects.toThrow(UploadUnavailableError);
    send.mockRejectedValueOnce({ $metadata: { httpStatusCode: 412 } });
    await expect(
      driver.copy('temporary/projects/p1/f1/upload', key, '"stale"', 'image/png'),
    ).rejects.toThrow(UploadUnavailableError);
  });

  it('follows continuation tokens when listing files', async () => {
    send.mockResolvedValueOnce({ Contents: [{ Key: key }], NextContinuationToken: 'next' });
    send.mockResolvedValueOnce({ Contents: [{ Key: `${key}2` }] });
    const pages = [];
    for await (const page of driver.list(prefix)) {
      pages.push(page);
    }
    expect(pages).toEqual([[key], [`${key}2`]]);
    expect(send.mock.calls[1][0].input).toMatchObject({
      Prefix: prefix,
      ContinuationToken: 'next',
    });
  });

  it.each(['', '/', 'projects/', 'projects/p1', 'projects/../'])(
    'rejects an unsafe prefix %p before listing',
    async (unsafe) => {
      await expect(driver.deleteFolder(unsafe)).rejects.toBeInstanceOf(ParamsError);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('refuses to delete keys from a similarly named project', async () => {
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Contents: [{ Key: 'projects/p10/image.png' }] });
    await expect(driver.deleteFolder(prefix)).rejects.toThrow('invalid deletion candidate');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('stops when the provider keeps returning the same keys after deletion', async () => {
    const page = { Contents: [{ Key: key }] };
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(page);
    await expect(driver.deleteFolder(prefix)).rejects.toThrow('made no progress');
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('propagates partial failures and retries from the remaining keys', async () => {
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Contents: [{ Key: key }] })
      .mockResolvedValueOnce({ Errors: [{ Key: key, Code: 'AccessDenied' }] });
    await expect(driver.deleteFolder(prefix)).rejects.toThrow('AccessDenied');
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Contents: [{ Key: key }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    await driver.deleteFolder(prefix);
    expect(send.mock.calls[5][0]).toBeInstanceOf(DeleteObjectsCommand);
    expect(send.mock.calls[6][0].input).toMatchObject({ Prefix: prefix });
  });

  it.each(['Enabled', 'Suspended'])('removes versions and delete markers (%s)', async (Status) => {
    const version = { Key: key, VersionId: 'v1' };
    const marker = { Key: key, VersionId: 'v2' };
    send
      .mockResolvedValueOnce({ Status })
      .mockResolvedValueOnce({
        Versions: [version],
        DeleteMarkers: [marker],
      })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    await driver.deleteFolder(prefix);
    expect(send.mock.calls[1][0]).toBeInstanceOf(ListObjectVersionsCommand);
    expect(send.mock.calls[2][0].input).toMatchObject({ Delete: { Objects: [version, marker] } });
  });
});
