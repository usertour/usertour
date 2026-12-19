import type { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Logger } from '@nestjs/common';

import type { Config } from '@/modules/common/types/config.type';

import {
  S3_CONNECTION_TIMEOUT_MS,
  S3_MAX_SOCKETS,
  S3_REQUEST_TIMEOUT_MS,
  S3_SLOW_REQUEST_MS,
} from '../constants/s3-client.constant';
import type { ByteRange } from '../types/byte-range.type';
import type { ConditionalCopyResult } from '../types/conditional-copy-result.type';
import type { StorageDriver } from '../types/storage-driver.type';
import type { StoredObject } from '../types/stored-object.type';
import type { StoredObjectInfo } from '../types/stored-object-info.type';
import type { StoredObjectStream } from '../types/stored-object-stream.type';
import type { UploadUrlOptions } from '../types/upload-url-options.type';
import type { WriteObjectOptions } from '../types/write-object-options.type';
import { assertStorageKey, assertStoragePrefix } from '../utils/storage-key.util';

/** ListObjectsV2 and DeleteObjects both cap a page at 1000 keys. */
const PAGE_SIZE = 1000;

type S3Error = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };

const statusOf = (error: unknown) => (error as S3Error)?.$metadata?.httpStatusCode;
const codeOf = (error: unknown) => (error as S3Error)?.name ?? (error as S3Error)?.Code;

const isNotFound = (error: unknown) =>
  statusOf(error) === 404 || codeOf(error) === 'NoSuchKey' || codeOf(error) === 'NotFound';

/** Copy-source keys are URL-encoded, except for the slashes between segments. */
const encodeCopySource = (bucket: string, key: string) =>
  `${bucket}/${encodeURIComponent(key).replace(/%2F/g, '/')}`;

/** Total object size from a `bytes 0-4099/12345` Content-Range header. */
const sizeFromContentRange = (contentRange: string | undefined): number | undefined => {
  const total = contentRange?.split('/')[1];
  return total && total !== '*' ? Number(total) : undefined;
};

export class S3StorageDriver implements StorageDriver {
  private readonly logger = new Logger(S3StorageDriver.name);
  private readonly client: S3Client;
  /** Signs upload URLs; its endpoint is the browser-reachable one when they differ. */
  private readonly presignClient: S3Client;
  private readonly bucket: string;
  /** Set once the backend answers a conditional copy with 501, so later uploads skip the attempt. */
  private conditionalCopyUnsupported = false;
  private closed = false;

  constructor(options: Config['storage']['s3']) {
    const base: S3ClientConfig = {
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      // Only with both halves of a key pair; otherwise the SDK's default
      // credential chain (instance role, web identity, profile) applies.
      credentials:
        options.accessKeyId && options.secretAccessKey
          ? { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey }
          : undefined,
      // Checksums only where S3 requires them. The SDK's newer default adds
      // CRC32 checksums to every request — including presigned upload URLs,
      // where a checksum of the empty body breaks the browser's PUT — and not
      // every S3-compatible backend supports them.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: {
        connectionTimeout: S3_CONNECTION_TIMEOUT_MS,
        requestTimeout: S3_REQUEST_TIMEOUT_MS,
        throwOnRequestTimeout: true,
        httpsAgent: { maxSockets: S3_MAX_SOCKETS },
      },
    };
    this.client = new S3Client({ ...base, endpoint: options.endpoint || undefined });
    this.presignClient = options.presignedUrlBase
      ? new S3Client({ ...base, endpoint: options.presignedUrlBase })
      : this.client;
    this.bucket = options.bucket;
  }

  async head(key: string): Promise<StoredObjectInfo | null> {
    assertStorageKey(key);
    try {
      const response = await this.measure('HeadObject', key, () =>
        this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })),
      );
      return {
        size: response.ContentLength ?? 0,
        etag: response.ETag,
        contentType: response.ContentType,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async read(key: string, range?: ByteRange): Promise<StoredObject | null> {
    assertStorageKey(key);
    try {
      const response = await this.measure('GetObject', key, () =>
        this.client.send(
          new GetObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Range: range ? `bytes=${range.start}-${range.end}` : undefined,
          }),
        ),
      );
      const body = Buffer.from((await response.Body?.transformToByteArray()) ?? []);
      return {
        body,
        size: sizeFromContentRange(response.ContentRange) ?? response.ContentLength ?? body.length,
        etag: response.ETag,
        contentType: response.ContentType,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      // A range starting past the end: only an empty object answers 416 to a
      // range that starts at 0.
      if (range && statusOf(error) === 416) {
        const info = await this.head(key);
        return info && { ...info, body: Buffer.alloc(0) };
      }
      throw error;
    }
  }

  async stream(key: string): Promise<StoredObjectStream | null> {
    assertStorageKey(key);
    try {
      const response = await this.measure('GetObject', key, () =>
        this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key })),
      );
      return {
        body: response.Body as Readable,
        size: response.ContentLength ?? 0,
        etag: response.ETag,
        contentType: response.ContentType,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async write(key: string, body: Buffer | Readable, options: WriteObjectOptions): Promise<void> {
    assertStorageKey(key);
    if (Buffer.isBuffer(body)) {
      if (options.contentLength !== undefined && body.length !== options.contentLength) {
        throw new Error(
          `Refusing to write ${key}: ${body.length} bytes, expected ${options.contentLength}`,
        );
      }
    } else if (options.contentLength === undefined) {
      // S3 rejects a streamed PUT without a length.
      throw new Error(`Refusing to write ${key}: a streamed body needs a contentLength`);
    }
    await this.measure('PutObject', key, () =>
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: options.contentType,
          ContentLength: options.contentLength ?? (body as Buffer).length,
          CacheControl: options.cacheControl,
          ContentDisposition: options.contentDisposition,
        }),
      ),
    );
  }

  async copyIfMatch(
    sourceKey: string,
    targetKey: string,
    etag: string,
    options: WriteObjectOptions,
  ): Promise<ConditionalCopyResult> {
    assertStorageKey(sourceKey);
    assertStorageKey(targetKey);
    if (this.conditionalCopyUnsupported) {
      return 'unsupported';
    }
    try {
      await this.measure('CopyObject', targetKey, () =>
        this.client.send(
          new CopyObjectCommand({
            Bucket: this.bucket,
            Key: targetKey,
            CopySource: encodeCopySource(this.bucket, sourceKey),
            CopySourceIfMatch: etag,
            // REPLACE, not the default COPY: the source was uploaded as
            // application/octet-stream and the target must not inherit that.
            MetadataDirective: 'REPLACE',
            ContentType: options.contentType,
            CacheControl: options.cacheControl,
            ContentDisposition: options.contentDisposition,
          }),
        ),
      );
      return 'copied';
    } catch (error) {
      if (statusOf(error) === 412 || codeOf(error) === 'PreconditionFailed') {
        return 'source-changed';
      }
      if (isNotFound(error)) {
        return 'source-changed';
      }
      if (statusOf(error) === 501 || codeOf(error) === 'NotImplemented') {
        this.conditionalCopyUnsupported = true;
        this.logger.warn(
          'The storage backend does not support conditional copies; uploads are promoted by re-writing the verified bytes instead.',
        );
        return 'unsupported';
      }
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    await this.measure('DeleteObject', key, () =>
      this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })),
    );
  }

  async deleteMany(keys: string[]): Promise<void> {
    const unique = [...new Set(keys)];
    for (const key of unique) {
      assertStorageKey(key);
    }
    for (let i = 0; i < unique.length; i += PAGE_SIZE) {
      await this.deleteBatch(unique.slice(i, i + PAGE_SIZE));
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    assertStoragePrefix(prefix);
    let deleted = 0;
    let continuationToken: string | undefined;
    do {
      const page = await this.measure('ListObjectsV2', prefix, () =>
        this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            MaxKeys: PAGE_SIZE,
            ContinuationToken: continuationToken,
          }),
        ),
      );
      const keys = (page.Contents ?? []).flatMap((object) => (object.Key ? [object.Key] : []));
      if (keys.length > 0) {
        await this.deleteBatch(keys, prefix);
        deleted += keys.length;
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
    return deleted;
  }

  private async deleteBatch(keys: string[], prefix?: string): Promise<void> {
    const target = prefix ?? `${keys.length} key(s)`;
    const response = await this.measure('DeleteObjects', target, () =>
      this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        }),
      ),
    );
    // DeleteObjects answers 200 even when some keys failed; the failures
    // are only in the body.
    const errors = response.Errors ?? [];
    if (errors.length > 0) {
      const [first] = errors;
      const scope = prefix ? ` under ${prefix}` : '';
      throw new Error(
        `Failed to delete ${errors.length} of ${keys.length} object(s)${scope}, e.g. ${first.Key}: ${first.Code} ${first.Message ?? ''}`.trim(),
      );
    }
  }

  async createUploadUrl(key: string, options: UploadUrlOptions): Promise<string> {
    assertStorageKey(key);
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: options.contentType,
      ContentLength: options.contentLength,
    });
    // Both headers are signed: the browser can't upload another type or size.
    return getSignedUrl(this.presignClient, command, {
      expiresIn: options.expiresInSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.client.destroy();
    if (this.presignClient !== this.client) {
      this.presignClient.destroy();
    }
  }

  private async measure<T>(operation: string, key: string, run: () => Promise<T>): Promise<T> {
    const startedAt = Date.now();
    try {
      return await run();
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= S3_SLOW_REQUEST_MS) {
        this.logger.warn(`Slow S3 ${operation} on ${key}: ${elapsed} ms`);
      }
    }
  }
}
