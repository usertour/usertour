import { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';

import { S3StorageDriver } from './s3.driver';

const OPTIONS = {
  region: 'us-east-1',
  endpoint: '',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret',
  bucket: 'assets',
  forcePathStyle: false,
  presignedUrlBase: '',
};

const s3Error = (status: number, name: string) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

const body = (text: string) => ({
  transformToByteArray: async () => new Uint8Array(Buffer.from(text)),
});

describe('S3StorageDriver', () => {
  let send: jest.SpyInstance;
  let driver: S3StorageDriver;

  beforeEach(() => {
    send = jest.spyOn(S3Client.prototype, 'send');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    driver = new S3StorageDriver(OPTIONS);
  });

  afterEach(() => {
    driver.close();
    jest.restoreAllMocks();
  });

  const sent = <T>(type: new (...args: never[]) => T) =>
    send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof type)
      .map((command) => command.input);

  describe('head', () => {
    it('returns size, ETag and type', async () => {
      send.mockResolvedValue({ ContentLength: 11, ETag: '"abc"', ContentType: 'image/png' });

      expect(await driver.head('projects/p1/f1.png')).toEqual({
        size: 11,
        etag: '"abc"',
        contentType: 'image/png',
      });
      expect(sent(HeadObjectCommand)).toEqual([{ Bucket: 'assets', Key: 'projects/p1/f1.png' }]);
    });

    it('answers null for a missing object', async () => {
      send.mockRejectedValue(s3Error(404, 'NotFound'));

      expect(await driver.head('projects/p1/f1.png')).toBeNull();
    });

    it('rethrows other failures', async () => {
      send.mockRejectedValue(s3Error(403, 'AccessDenied'));

      await expect(driver.head('projects/p1/f1.png')).rejects.toThrow('AccessDenied');
    });

    it('validates the key before sending anything', async () => {
      await expect(driver.head('../f1.png')).rejects.toThrow(/Invalid storage key/);
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('read', () => {
    it('reads a range and takes the full size from Content-Range', async () => {
      send.mockResolvedValue({
        Body: body('hello'),
        ContentLength: 5,
        ContentRange: 'bytes 0-4/11',
        ETag: '"abc"',
        ContentType: 'application/octet-stream',
      });

      expect(await driver.read('pending/f1', { start: 0, end: 4095 })).toEqual({
        body: Buffer.from('hello'),
        size: 11,
        etag: '"abc"',
        contentType: 'application/octet-stream',
      });
      expect(sent(GetObjectCommand)).toEqual([
        { Bucket: 'assets', Key: 'pending/f1', Range: 'bytes=0-4095' },
      ]);
    });

    it('reads a whole object', async () => {
      send.mockResolvedValue({ Body: body('hello world'), ContentLength: 11, ETag: '"abc"' });

      expect(await driver.read('pending/f1')).toMatchObject({
        body: Buffer.from('hello world'),
        size: 11,
      });
      expect(sent(GetObjectCommand)[0].Range).toBeUndefined();
    });

    it('answers an empty body when the range starts past the end', async () => {
      send
        .mockRejectedValueOnce(s3Error(416, 'InvalidRange'))
        .mockResolvedValueOnce({ ContentLength: 0, ETag: '"empty"' });

      expect(await driver.read('pending/f1', { start: 0, end: 4095 })).toEqual({
        body: Buffer.alloc(0),
        size: 0,
        etag: '"empty"',
        contentType: undefined,
      });
    });

    it('answers null for a missing object', async () => {
      send.mockRejectedValue(s3Error(404, 'NoSuchKey'));

      expect(await driver.read('pending/f1')).toBeNull();
    });
  });

  describe('write', () => {
    it('puts the object with its headers', async () => {
      send.mockResolvedValue({});

      await driver.write('projects/p1/f1.svg', Buffer.from('<svg/>'), {
        contentType: 'image/svg+xml',
        cacheControl: 'public, max-age=31536000, immutable',
        contentDisposition: 'attachment',
      });

      expect(sent(PutObjectCommand)).toEqual([
        {
          Bucket: 'assets',
          Key: 'projects/p1/f1.svg',
          Body: Buffer.from('<svg/>'),
          ContentType: 'image/svg+xml',
          ContentLength: 6,
          CacheControl: 'public, max-age=31536000, immutable',
          ContentDisposition: 'attachment',
        },
      ]);
    });

    it('refuses a buffer of another length than declared', async () => {
      await expect(
        driver.write('pending/f1', Buffer.from('hello'), {
          contentType: 'image/png',
          contentLength: 11,
        }),
      ).rejects.toThrow(/Refusing to write/);
      expect(send).not.toHaveBeenCalled();
    });

    it('refuses a stream without a length', async () => {
      await expect(
        driver.write('pending/f1', Readable.from([Buffer.from('x')]), { contentType: 'image/png' }),
      ).rejects.toThrow(/needs a contentLength/);
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('copyIfMatch', () => {
    const final = { contentType: 'image/png', cacheControl: 'public, max-age=31536000' };

    it('copies only the inspected version and replaces its metadata', async () => {
      send.mockResolvedValue({});

      expect(await driver.copyIfMatch('pending/f 1', 'projects/p1/f1.png', '"abc"', final)).toBe(
        'copied',
      );
      expect(sent(CopyObjectCommand)).toEqual([
        {
          Bucket: 'assets',
          Key: 'projects/p1/f1.png',
          CopySource: 'assets/pending/f%201',
          CopySourceIfMatch: '"abc"',
          MetadataDirective: 'REPLACE',
          ContentType: 'image/png',
          CacheControl: 'public, max-age=31536000',
          ContentDisposition: undefined,
        },
      ]);
    });

    it.each([
      ['412', s3Error(412, 'PreconditionFailed')],
      ['a missing source', s3Error(404, 'NoSuchKey')],
    ])('reports a changed source on %s', async (_, error) => {
      send.mockRejectedValue(error);

      expect(await driver.copyIfMatch('pending/f1', 'projects/p1/f1.png', '"abc"', final)).toBe(
        'source-changed',
      );
    });

    it('remembers a backend without conditional copies', async () => {
      send.mockRejectedValue(s3Error(501, 'NotImplemented'));

      expect(await driver.copyIfMatch('pending/f1', 'projects/p1/f1.png', '"abc"', final)).toBe(
        'unsupported',
      );
      expect(await driver.copyIfMatch('pending/f2', 'projects/p1/f2.png', '"def"', final)).toBe(
        'unsupported',
      );
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('rethrows other failures', async () => {
      send.mockRejectedValue(s3Error(500, 'InternalError'));

      await expect(
        driver.copyIfMatch('pending/f1', 'projects/p1/f1.png', '"abc"', final),
      ).rejects.toThrow('InternalError');
    });
  });

  describe('deleteMany', () => {
    it('deduplicates keys and deletes them in batches of 1000', async () => {
      send.mockResolvedValue({});
      const keys = Array.from({ length: 1001 }, (_, i) => `projects/p1/f${i}.png`);

      await driver.deleteMany([keys[0], ...keys]);

      const deletes = sent(DeleteObjectsCommand);
      expect(deletes.map((input) => input.Delete?.Objects?.length)).toEqual([1000, 1]);
      expect(deletes[1].Delete).toEqual({
        Objects: [{ Key: 'projects/p1/f1000.png' }],
        Quiet: true,
      });
    });

    it('sends nothing for an empty list', async () => {
      await driver.deleteMany([]);

      expect(send).not.toHaveBeenCalled();
    });

    it('fails when some keys could not be deleted', async () => {
      send.mockResolvedValue({
        Errors: [{ Key: 'projects/p1/b.png', Code: 'AccessDenied', Message: 'denied' }],
      });

      await expect(driver.deleteMany(['projects/p1/a.png', 'projects/p1/b.png'])).rejects.toThrow(
        'Failed to delete 1 of 2 object(s), e.g. projects/p1/b.png: AccessDenied denied',
      );
    });

    it('validates every key before sending anything', async () => {
      await expect(driver.deleteMany(['projects/p1/a.png', '../escape.png'])).rejects.toThrow(
        /Invalid storage key/,
      );

      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('deletePrefix', () => {
    it('lists and deletes page by page', async () => {
      const page1 = Array.from({ length: 1000 }, (_, i) => ({ Key: `projects/p1/f${i}.png` }));
      send.mockImplementation(async (command) => {
        if (command instanceof ListObjectsV2Command) {
          return command.input.ContinuationToken
            ? { Contents: [{ Key: 'projects/p1/last.png' }], IsTruncated: false }
            : { Contents: page1, IsTruncated: true, NextContinuationToken: 'next' };
        }
        return {};
      });

      expect(await driver.deletePrefix('projects/p1/')).toBe(1001);

      expect(sent(ListObjectsV2Command)).toEqual([
        { Bucket: 'assets', Prefix: 'projects/p1/', MaxKeys: 1000, ContinuationToken: undefined },
        { Bucket: 'assets', Prefix: 'projects/p1/', MaxKeys: 1000, ContinuationToken: 'next' },
      ]);
      const deletes = sent(DeleteObjectsCommand);
      expect(deletes.map((input) => input.Delete?.Objects?.length)).toEqual([1000, 1]);
      expect(deletes[1].Delete).toEqual({
        Objects: [{ Key: 'projects/p1/last.png' }],
        Quiet: true,
      });
    });

    it('sends no delete for an empty listing', async () => {
      send.mockResolvedValue({ IsTruncated: false });

      expect(await driver.deletePrefix('projects/p1/')).toBe(0);
      expect(sent(DeleteObjectsCommand)).toEqual([]);
    });

    it('fails when some keys could not be deleted', async () => {
      send.mockImplementation(async (command) =>
        command instanceof ListObjectsV2Command
          ? { Contents: [{ Key: 'projects/p1/a.png' }, { Key: 'projects/p1/b.png' }] }
          : { Errors: [{ Key: 'projects/p1/b.png', Code: 'AccessDenied', Message: 'denied' }] },
      );

      await expect(driver.deletePrefix('projects/p1/')).rejects.toThrow(
        'Failed to delete 1 of 2 object(s) under projects/p1/, e.g. projects/p1/b.png: AccessDenied denied',
      );
    });

    it('never takes an empty prefix', async () => {
      await expect(driver.deletePrefix('')).rejects.toThrow(/Invalid storage prefix/);
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe('createUploadUrl', () => {
    const upload = {
      contentType: 'application/octet-stream',
      contentLength: 1234,
      expiresInSeconds: 900,
    };

    it('signs the type and length, and nothing that a browser PUT would not send', async () => {
      const url = new URL(await driver.createUploadUrl('pending/f1', upload));

      expect(url.origin).toBe('https://assets.s3.us-east-1.amazonaws.com');
      expect(url.pathname).toBe('/pending/f1');
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
      const params = [...url.searchParams.keys()].map((key) => key.toLowerCase());
      expect(params.filter((key) => key.includes('checksum'))).toEqual([]);
      expect(send).not.toHaveBeenCalled();
    });

    it('signs against the browser-reachable endpoint, path-style', async () => {
      driver = new S3StorageDriver({
        ...OPTIONS,
        endpoint: 'http://minio:9000',
        presignedUrlBase: 'https://files.example.com',
        forcePathStyle: true,
      });

      const url = new URL(await driver.createUploadUrl('pending/f1', upload));

      expect(url.origin).toBe('https://files.example.com');
      expect(url.pathname).toBe('/assets/pending/f1');
    });
  });

  describe('close', () => {
    it('destroys the S3 client once when no separate presign client is used', () => {
      const destroy = jest.spyOn(S3Client.prototype, 'destroy');

      driver.close();
      driver.close();

      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys both clients when STORAGE_S3_PRESIGNED_URL_BASE is set', () => {
      const destroy = jest.spyOn(S3Client.prototype, 'destroy');
      driver = new S3StorageDriver({
        ...OPTIONS,
        endpoint: 'http://minio:9000',
        presignedUrlBase: 'https://files.example.com',
      });

      driver.close();
      driver.close();

      expect(destroy).toHaveBeenCalledTimes(2);
    });
  });
});
