import {
  ParamsError,
  S3ConfigNotSetError,
  UploadUnavailableError,
} from '@/modules/common/errors/errors';
import type { Config } from '@/modules/common/types/config.type';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FileMetadata, StorageDriver } from './storage-driver';

@Injectable()
export class S3Driver implements StorageDriver, OnModuleDestroy {
  private client?: S3Client;

  constructor(private readonly config: ConfigService) {}

  // Self-hosted installations can boot without storage credentials.
  private connection() {
    const { bucket, region, endpoint, accessKeyId, secretAccessKey, forcePathStyle } =
      this.config.get<Config['aws']['s3']>('aws.s3') ?? {};
    if (!bucket || !region || !accessKeyId || !secretAccessKey) {
      throw new S3ConfigNotSetError();
    }
    this.client ??= new S3Client({
      region,
      endpoint: endpoint || undefined,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle,
      // The browser supplies the body after signing. Do not sign the checksum of an empty PUT.
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
    return { client: this.client, Bucket: bucket };
  }

  onModuleDestroy() {
    this.client?.destroy();
  }

  async signUpload(key: string, expiresIn: number, size?: number) {
    const { client, Bucket } = this.connection();
    return getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentLength: size }), {
      expiresIn,
    });
  }

  private uploadError(error: unknown): never {
    const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
      ?.httpStatusCode;
    if (status === 404 || status === 412) throw new UploadUnavailableError();
    throw error;
  }

  async stat(key: string): Promise<FileMetadata> {
    const { client, Bucket } = this.connection();
    const { ContentLength, ContentType, ETag } = await client
      .send(new HeadObjectCommand({ Bucket, Key: key }))
      .catch((error) => this.uploadError(error));
    if (ContentLength === undefined || !ETag) {
      throw new Error('Storage returned incomplete file metadata');
    }
    return { size: ContentLength, contentType: ContentType, etag: ETag };
  }

  async read(key: string, etag: string, maxBytes: number) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !etag || etag === '*') {
      throw new ParamsError();
    }
    const { client, Bucket } = this.connection();
    const { Body } = await client
      .send(
        new GetObjectCommand({ Bucket, Key: key, IfMatch: etag, Range: `bytes=0-${maxBytes - 1}` }),
      )
      .catch((error) => this.uploadError(error));
    if (!Body) {
      throw new Error('Storage returned no file body');
    }
    return Body.transformToByteArray();
  }

  async copy(source: string, target: string, etag: string, mimeType: string) {
    if (!etag || etag === '*' || !mimeType) {
      throw new ParamsError();
    }
    const { client, Bucket } = this.connection();
    await client
      .send(
        new CopyObjectCommand({
          Bucket,
          Key: target,
          CopySource: `${Bucket}/${source.split('/').map(encodeURIComponent).join('/')}`,
          CopySourceIfMatch: etag,
          // Use the verified type and discard metadata supplied by the uploader.
          MetadataDirective: 'REPLACE',
          ContentType: mimeType,
        }),
        { abortSignal: AbortSignal.timeout(10_000) },
      )
      .catch((error) => this.uploadError(error));
  }

  async *list(prefix: string) {
    const { client, Bucket } = this.connection();
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      yield (page.Contents ?? []).map(({ Key }) => Key);
      token = page.NextContinuationToken;
    } while (token);
  }

  async deleteFile(key: string) {
    const { client, Bucket } = this.connection();
    await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
  }

  // In a versioned bucket deleting a key alone leaves the file behind.
  private async firstBatch(prefix: string, versioned: boolean) {
    const { client, Bucket } = this.connection();
    const input = { Bucket, Prefix: prefix, MaxKeys: 1000 };
    if (versioned) {
      const page = await client.send(new ListObjectVersionsCommand(input));
      return [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map(
        ({ Key, VersionId }) => ({ Key, VersionId }),
      );
    }
    const page = await client.send(new ListObjectsV2Command(input));
    return (page.Contents ?? []).map(({ Key }) => ({ Key, VersionId: undefined }));
  }

  async deleteFolder(prefix: string) {
    if (!/^(temporary\/)?(projects|users)\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+\/)?$/.test(prefix)) {
      throw new ParamsError();
    }
    const { client, Bucket } = this.connection();
    const { Status } = await client.send(new GetBucketVersioningCommand({ Bucket }));
    const versioned = Status === 'Enabled' || Status === 'Suspended';
    // Drain from the start. A retry after a partially successful batch does the same.
    let previousFirst: string | undefined;
    for (;;) {
      const objects = await this.firstBatch(prefix, versioned);
      if (!objects.length) {
        return;
      }
      if (
        objects.some(({ Key, VersionId }) => !Key?.startsWith(prefix) || (versioned && !VersionId))
      ) {
        throw new Error('Storage returned an invalid deletion candidate');
      }
      const first = JSON.stringify(objects[0]);
      if (previousFirst === first) {
        throw new Error('Storage deletion made no progress');
      }
      previousFirst = first;
      const { Errors } = await client.send(
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: objects, Quiet: true },
        }),
      );
      if (Errors?.length) {
        throw new Error(`Failed to delete ${Errors.length} objects (${Errors[0].Code})`);
      }
    }
  }
}
