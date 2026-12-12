import {
  FileStorageUnavailableError,
  InvalidImageUploadError,
  UploadUnavailableError,
} from '@/modules/common/errors/errors';
import { BaseError } from '@/modules/common/errors/base-error';
import {
  FileStorageService,
  type FileLocation,
} from '@/modules/file-storage/services/file-storage.service';
import { finalKey } from '@/modules/file-storage/utils/file-path.util';
import { Injectable, Logger } from '@nestjs/common';
import { createId } from '@paralleldrive/cuid2';
import type { File, Prisma } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';
import { PENDING_LIFETIME_MS, UPLOAD_SIGNATURE_SECONDS } from '../constants/file-upload.constant';
import type { FileUploadRequest } from '../types/file-upload-request.type';
import { fileOwner, requireUploadAccess } from '../utils/file-owner.util';
import { imageLeaf, verifyImage } from '../utils/image-upload.util';
import { lockFile } from '../utils/lock-file.util';

@Injectable()
export class FileService {
  private readonly logger = new Logger(FileService.name);

  constructor(
    private readonly storage: FileStorageService,
    private readonly prisma: PrismaService,
  ) {}

  // The old mutation supplies no owner. Never infer ownership from the active project.
  createLegacyUpload(fileName: string) {
    return this.storage.signLegacyUpload(fileName);
  }

  async createFileUpload(userId: string, input: FileUploadRequest) {
    const { purpose, projectId, mimeType, size } = input;
    const name = input.fileName.trim();
    const personal = purpose === 'USER_AVATAR';
    if (
      !name ||
      name.length > 255 ||
      name.includes('\0') ||
      (personal ? projectId != null : !projectId)
    ) {
      throw new InvalidImageUploadError();
    }
    const ownerIds = { userId: personal ? userId : null, projectId: projectId ?? null };
    const owner = fileOwner(ownerIds);
    const id = createId();
    const path = finalKey(owner, id, imageLeaf(purpose, mimeType, size));
    // Verify that the instance has opted in and can serve the final image.
    this.storage.publicUrl(path);
    return this.prisma.$transaction(async (tx) => {
      await requireUploadAccess(tx, userId, owner, purpose);
      await tx.file.create({
        data: {
          id,
          ...ownerIds,
          createdById: userId,
          name,
          purpose,
          mimeType,
          size,
          path,
          expiresAt: new Date(Date.now() + PENDING_LIFETIME_MS),
        },
      });
      const signedUrl = await this.storage.signUpload(
        { owner, fileId: id },
        UPLOAD_SIGNATURE_SECONDS,
        size,
      );
      return { id, signedUrl };
    });
  }

  private async authorize(tx: Prisma.TransactionClient, file: File | undefined, userId: string) {
    if (!file || file.deletedAt || file.createdById !== userId) throw new UploadUnavailableError();
    const owner = fileOwner(file);
    await requireUploadAccess(tx, userId, owner, file.purpose);
    const location = { owner, fileId: file.id };
    const result = { id: file.id, url: this.storage.publicUrl(file.path) };
    if (file.status === 'UPLOADED') return { location, result };
    if (!file.expiresAt || file.expiresAt.getTime() <= Date.now()) {
      throw new UploadUnavailableError();
    }
    const leaf = imageLeaf(file.purpose, file.mimeType, Number(file.size));
    if (file.path !== finalKey(owner, file.id, leaf)) throw new InvalidImageUploadError();
    return { location, result, leaf };
  }

  private async inspect(file: File, location: FileLocation) {
    const { size, etag } = await this.storage.getUploadMetadata(location);
    if (size !== Number(file.size)) throw new InvalidImageUploadError();
    const bytes = await this.storage.readUpload(location, etag, size);
    if (bytes.byteLength !== size) throw new InvalidImageUploadError();
    await verifyImage(bytes, file.mimeType);
    return etag;
  }

  async completeFileUpload(userId: string, fileId: string) {
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    const { location, result } = await this.authorize(this.prisma, file, userId);
    if (file.status === 'UPLOADED') return result;

    // Never hold a database connection while downloading and decoding a file.
    let etag: string;
    try {
      etag = await this.inspect(file, location);
    } catch (error) {
      // A simultaneous completion can remove the temporary object as we read it.
      const current = await this.prisma.file.findUnique({ where: { id: fileId } });
      if (current?.status === 'UPLOADED') {
        return (await this.authorize(this.prisma, current, userId)).result;
      }
      this.storageError(fileId, error);
    }

    const completed = await this.prisma.$transaction(
      async (tx) => {
        const current = await lockFile(tx, fileId);
        const checked = await this.authorize(tx, current, userId);
        if (current.status === 'UPLOADED') return { result: checked.result, promoted: false };
        if (
          current.path !== file.path ||
          current.size !== file.size ||
          current.mimeType !== file.mimeType ||
          current.purpose !== file.purpose
        ) {
          throw new UploadUnavailableError();
        }
        // Keep the source until commit. A failed DB write leaves a retryable
        // pending row and expiry can still remove either object.
        try {
          await this.storage.promoteUpload(checked.location, checked.leaf, etag, current.mimeType);
        } catch (error) {
          this.storageError(fileId, error);
        }
        await tx.file.update({
          where: { id: fileId },
          data: { status: 'UPLOADED', expiresAt: null },
        });
        return { result: checked.result, promoted: true };
      },
      { timeout: 15_000 },
    );

    // The bucket lifecycle also covers late PUT retries and noncurrent versions.
    if (completed.promoted) {
      await this.storage
        .deleteUpload(location)
        .catch(() =>
          this.logger.warn(`Temporary file cleanup deferred to storage lifecycle for ${fileId}`),
        );
    }
    return completed.result;
  }

  private storageError(fileId: string, error: unknown): never {
    if (error instanceof BaseError) throw error;
    this.logger.error(
      `Storage operation failed for file ${fileId} (${error instanceof Error ? error.name : 'unknown'})`,
    );
    throw new FileStorageUnavailableError();
  }
}
