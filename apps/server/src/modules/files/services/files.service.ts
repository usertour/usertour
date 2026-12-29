import { randomUUID } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type File, FileStatus } from '@prisma/client';
import { roleCan, type UploadImageMimeType } from '@usertour/constants';
import { Capability, type FilePurpose, Role, UserFilePurpose } from '@usertour/types';
import { PrismaService } from 'nestjs-prisma';

import {
  FileContentInvalidError,
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadInProgressError,
  FileUploadNotFoundError,
  ImageTooLargeError,
  StorageUnavailableError,
} from '@/modules/common/errors/errors';
import { LOCAL_FILES_ROUTE } from '@/modules/storage/constants/local-files-route.constant';
import { StorageService } from '@/modules/storage/services/storage.service';
import type { WriteObjectOptions } from '@/modules/storage/types/write-object-options.type';

import {
  COMPLETE_UPLOAD_WINDOW_MS,
  DIRECT_UPLOAD_CONTENT_TYPE,
  INSPECT_BYTES,
  MAX_IMAGE_PIXELS,
  PUBLISHED_FILE_CACHE_CONTROL,
  UPLOAD_URL_TTL_SECONDS,
} from '../constants/file-upload.constant';
import type { FileUploadTarget } from '../types/file-upload-target.type';
import type { NewFileUpload, NewUserFileUpload } from '../types/new-file-upload.type';
import type { UploadedFile } from '../types/uploaded-file.type';
import { pendingFileKey, publishedFileKey } from '../utils/file-key.util';
import { imageDimensions } from '../utils/image-dimensions.util';
import { sanitizeSvg } from '../utils/sanitize-svg.util';
import { SNIFF_BYTES, sniffImageType } from '../utils/sniff-image-type.util';
import { isFilePurpose, isUploadImageMimeType, maxUploadBytes } from '../utils/upload-limits.util';
import { createUploadToken, isValidUploadToken } from '../utils/upload-token.util';
import { isUserFilePurpose, userFilePolicies } from '../utils/user-file-policy.util';

const SVG = 'image/svg+xml';

const UPLOADER_ROLES = Object.values(Role).filter((role) => roleCan(role, Capability.FileUpload));

/**
 * Headers a published object is served with. SVGs download when opened
 * directly: `<img>` ignores Content-Disposition, but a browser navigating to
 * the file would otherwise render it as a document.
 */
const publishedObjectOptions = (mimeType: UploadImageMimeType): WriteObjectOptions => ({
  contentType: mimeType,
  cacheControl: PUBLISHED_FILE_CACHE_CONTROL,
  ...(mimeType === SVG ? { contentDisposition: 'attachment' } : {}),
});

/**
 * Project and user uploads share the signed PUT to pending/{fileId}.
 * Completion checks ownership and publishes under the appropriate prefix.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly configService: ConfigService,
  ) {}

  /** `apiOrigin`: where this server is reachable, for the local driver's upload route. */
  async createFileUpload(
    userId: string,
    upload: NewFileUpload,
    apiOrigin: string,
  ): Promise<FileUploadTarget> {
    const { projectId, purpose, contentType, size } = upload;
    if (!isFilePurpose(purpose) || !isUploadImageMimeType(contentType)) {
      throw new FileTypeNotAllowedError();
    }
    const maxBytes = maxUploadBytes(purpose, contentType);
    if (size > maxBytes) {
      throw new FileTooLargeError(maxBytes);
    }
    return this.reserveUpload(
      userId,
      { projectId, purpose, mimeType: contentType, size },
      apiOrigin,
    );
  }

  createUserFileUpload(userId: string, upload: NewUserFileUpload, apiOrigin: string) {
    const { purpose, contentType, size } = upload;
    if (!isUserFilePurpose(purpose)) throw new FileTypeNotAllowedError();
    const policy = userFilePolicies[purpose];
    if (contentType !== policy.inputType) throw new FileTypeNotAllowedError();
    if (size < 1) throw new FileContentInvalidError();
    if (size > policy.maxBytes) throw new FileTooLargeError(policy.maxBytes);
    return this.reserveUpload(userId, { userId, purpose, mimeType: contentType, size }, apiOrigin);
  }

  private async reserveUpload(
    userId: string,
    upload: (
      | { projectId: string; purpose: FilePurpose }
      | { userId: string; purpose: UserFilePurpose }
    ) & {
      mimeType: string;
      size: number;
    },
    apiOrigin: string,
  ): Promise<FileUploadTarget> {
    const { size } = upload;
    if (!this.storage.isEnabled()) {
      throw new StorageUnavailableError();
    }

    const id = randomUUID();
    const key = pendingFileKey(id);
    await this.prisma.file.create({
      data: {
        id,
        key,
        ...upload,
        status: FileStatus.PENDING,
        createdByUserId: userId,
      },
    });
    try {
      const uploadUrl =
        (await this.storage.createUploadUrl(key, {
          contentType: DIRECT_UPLOAD_CONTENT_TYPE,
          contentLength: size,
          expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
        })) ?? this.localUploadUrl(id, size, apiOrigin);
      return { fileId: id, uploadUrl };
    } catch (error) {
      await this.prisma.file.deleteMany({ where: { id } });
      throw error;
    }
  }

  /**
   * Verifies an uploaded file and publishes it. Safe to call again: a file
   * already published returns the same URL, one being published by another
   * request answers FileUploadInProgressError (retry shortly). Only the
   * request that claims the row (PENDING → PROCESSING) works on it, and the
   * losing side never deletes anything, so a retry can't remove the
   * object a concurrent request just published.
   */
  async completeFileUpload(
    userId: string,
    fileId: string,
    apiOrigin: string,
  ): Promise<UploadedFile> {
    // The claim re-checks what the permission guard checked: the request may
    // have waited on a slow upload while the member was removed or the
    // project deleted.
    const claimed = await this.prisma.file.updateMany({
      where: {
        id: fileId,
        status: FileStatus.PENDING,
        createdAt: { gt: new Date(Date.now() - COMPLETE_UPLOAD_WINDOW_MS) },
        project: {
          deletedAt: null,
          users: { some: { userId, role: { in: UPLOADER_ROLES } } },
        },
      },
      data: { status: FileStatus.PROCESSING },
    });
    if (claimed.count === 0) {
      return await this.completedElsewhere(fileId, apiOrigin);
    }
    const file = await this.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    return await this.publish(file, apiOrigin);
  }

  /**
   * The pending object key and size the local upload route may write, or null
   * when the token doesn't authorize an upload of this file right now.
   */
  async authorizeLocalUpload(
    fileId: string,
    token: string,
  ): Promise<{ key: string; size: number } | null> {
    const file = await this.prisma.file.findFirst({
      where: {
        id: fileId,
        status: FileStatus.PENDING,
        OR: [
          { project: { deletedAt: null } },
          { user: { disabled: false }, purpose: { in: Object.values(UserFilePurpose) } },
        ],
      },
      select: { key: true, size: true },
    });
    if (
      !file ||
      !isValidUploadToken(this.uploadTokenSecret(), token, { fileId, size: file.size }, new Date())
    ) {
      return null;
    }
    return file;
  }

  private localUploadUrl(fileId: string, size: number, apiOrigin: string): string {
    const expiresAt = new Date(Date.now() + UPLOAD_URL_TTL_SECONDS * 1000);
    const token = createUploadToken(this.uploadTokenSecret(), { fileId, size }, expiresAt);
    return `${apiOrigin}/${LOCAL_FILES_ROUTE}/upload/${fileId}?token=${encodeURIComponent(token)}`;
  }

  private uploadTokenSecret(): string {
    return this.configService.get<string>('auth.jwt.secret') as string;
  }

  /** Answers a complete call that didn't claim the row. */
  private async completedElsewhere(fileId: string, apiOrigin: string): Promise<UploadedFile> {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
      select: { status: true, key: true, projectId: true },
    });
    if (file?.projectId && file.status === FileStatus.UPLOADED) {
      return { id: fileId, url: this.storage.publicUrl(file.key, apiOrigin) };
    }
    if (file?.status === FileStatus.PROCESSING) {
      throw new FileUploadInProgressError();
    }
    throw new FileUploadNotFoundError();
  }

  /**
   * Publishes only bytes it has checked: the upload URL stays valid after the
   * check, so the pending object may be replaced at any moment. A conditional
   * copy publishes the checked version or nothing; otherwise (SVGs, which are
   * rewritten, files whose dimensions lie past the first bytes, and backends
   * without conditional copies) the whole file is read once, checked, and
   * written from that buffer.
   */
  private async publish(file: File, apiOrigin: string): Promise<UploadedFile> {
    let publishedKey: string | null = null;
    try {
      if (!file.projectId || !isFilePurpose(file.purpose)) {
        throw new FileUploadNotFoundError();
      }
      const purpose = file.purpose;
      const head = await this.storage.read(file.key, { start: 0, end: INSPECT_BYTES - 1 });
      if (!head) {
        throw new FileUploadNotFoundError();
      }
      const { mimeType, checked } = this.inspect(purpose, head.body, head.size);
      if (checked && mimeType !== SVG && head.etag) {
        publishedKey = publishedFileKey(file.projectId, file.id, mimeType);
        const result = await this.storage.copyIfMatch(
          file.key,
          publishedKey,
          head.etag,
          publishedObjectOptions(mimeType),
        );
        if (result === 'copied') {
          return await this.markUploaded(file, publishedKey, mimeType, head.size, apiOrigin);
        }
        publishedKey = null;
        if (result === 'source-changed') {
          throw new FileContentInvalidError();
        }
      }

      const whole = await this.storage.read(file.key);
      if (!whole) {
        throw new FileUploadNotFoundError();
      }
      const { mimeType: wholeType, checked: wholeChecked } = this.inspect(
        purpose,
        whole.body,
        whole.body.length,
      );
      if (!wholeChecked) {
        throw new FileContentInvalidError();
      }
      const bytes = wholeType === SVG ? sanitizeSvg(whole.body) : whole.body;
      if (!bytes) {
        throw new FileContentInvalidError();
      }
      publishedKey = publishedFileKey(file.projectId, file.id, wholeType);
      await this.storage.write(publishedKey, bytes, {
        ...publishedObjectOptions(wholeType),
        contentLength: bytes.length,
      });
      return await this.markUploaded(file, publishedKey, wholeType, bytes.length, apiOrigin);
    } catch (error) {
      return await this.recoverFailedPublish(file, publishedKey, error, apiOrigin);
    }
  }

  /**
   * The file's real type, if the purpose accepts it at this size and these
   * dimensions. `bytes` may be just the file's first bytes; `checked` is
   * false when its dimensions lie past them, and the whole file must be read.
   */
  private inspect(
    purpose: FilePurpose,
    bytes: Buffer,
    size: number,
  ): { mimeType: UploadImageMimeType; checked: boolean } {
    const mimeType = sniffImageType(bytes.subarray(0, SNIFF_BYTES));
    if (!mimeType) {
      throw new FileTypeNotAllowedError();
    }
    const maxBytes = maxUploadBytes(purpose, mimeType);
    if (size > maxBytes) {
      throw new FileTooLargeError(maxBytes);
    }
    if (mimeType === SVG) {
      return { mimeType, checked: true };
    }
    const dimensions = imageDimensions(bytes, mimeType);
    if (!dimensions) {
      return { mimeType, checked: false };
    }
    if (dimensions.width * dimensions.height > MAX_IMAGE_PIXELS) {
      throw new ImageTooLargeError(dimensions.width, dimensions.height, MAX_IMAGE_PIXELS);
    }
    return { mimeType, checked: true };
  }

  private async markUploaded(
    file: File,
    key: string,
    mimeType: UploadImageMimeType,
    size: number,
    apiOrigin: string,
  ): Promise<UploadedFile> {
    // No second permission or project check: the claim authorized this
    // upload, and only seconds of checking and copying have passed since. A
    // member removed meanwhile only publishes the upload they were allowed to
    // make. A project deleted meanwhile is purged a day later at the earliest
    // (PROJECT_DELETION_GRACE_DAYS ≥ 1), and this file goes with it. Should
    // the row be gone anyway, nothing is updated and the published object is
    // discarded (recoverFailedPublish).
    const { count } = await this.prisma.file.updateMany({
      where: { id: file.id, status: FileStatus.PROCESSING },
      data: { status: FileStatus.UPLOADED, key, mimeType, size, completedAt: new Date() },
    });
    if (count !== 1) {
      throw new FileUploadNotFoundError();
    }
    await this.storage.delete(file.key).catch((error) => {
      this.logger.warn(`Couldn't delete ${file.key} after publishing it: ${error}`);
    });
    return { id: file.id, url: this.storage.publicUrl(key, apiOrigin) };
  }

  /**
   * Once publishing has started, the row decides: the update may have
   * committed even though the call failed (a dropped connection), and then
   * the file is live. Anything this can't clean up — or can't tell — is left
   * to the cleanup job, which only takes rows still PENDING / PROCESSING.
   */
  private async recoverFailedPublish(
    file: File,
    publishedKey: string | null,
    error: unknown,
    apiOrigin: string,
  ): Promise<UploadedFile> {
    if (publishedKey) {
      let current: { status: FileStatus; key: string } | null;
      try {
        current = await this.prisma.file.findUnique({
          where: { id: file.id },
          select: { status: true, key: true },
        });
      } catch (lookupError) {
        this.logger.error(`Couldn't check file ${file.id} after a failed publish: ${lookupError}`);
        throw error;
      }
      if (current?.status === FileStatus.UPLOADED) {
        return { id: file.id, url: this.storage.publicUrl(current.key, apiOrigin) };
      }
    }
    await this.discard(file, publishedKey);
    throw error;
  }

  /** Deletes a failed upload's objects, then its row; the row stays while an object may remain. */
  private async discard(file: File, publishedKey: string | null): Promise<void> {
    try {
      if (publishedKey) {
        await this.storage.delete(publishedKey);
      }
      await this.storage.delete(file.key);
      await this.prisma.file.deleteMany({
        where: { id: file.id, status: FileStatus.PROCESSING },
      });
    } catch (error) {
      this.logger.warn(`Couldn't discard failed upload ${file.id}; cleanup will retry: ${error}`);
    }
  }
}
