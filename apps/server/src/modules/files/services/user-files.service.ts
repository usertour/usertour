import { Injectable, Logger } from '@nestjs/common';
import { FileStatus } from '@prisma/client';
import { UserFilePurpose } from '@usertour/types';
import { PrismaService } from 'nestjs-prisma';

import {
  FileContentInvalidError,
  FileUploadInProgressError,
  FileUploadNotFoundError,
} from '@/modules/common/errors/errors';
import { StorageService } from '@/modules/storage/services/storage.service';

import { COMPLETE_UPLOAD_WINDOW_MS } from '../constants/file-upload.constant';
import { publishedUserFileKey } from '../utils/file-key.util';
import { SNIFF_BYTES, sniffImageType } from '../utils/sniff-image-type.util';
import {
  isUserFilePurpose,
  USER_FILE_CACHE_CONTROL,
  userFilePolicies,
} from '../utils/user-file-policy.util';
import { FileCleanupService } from './file-cleanup.service';

@Injectable()
export class UserFilesService {
  private readonly logger = new Logger(UserFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly cleanup: FileCleanupService,
  ) {}

  async currentUserFile(userId: string, purpose: UserFilePurpose) {
    return this.prisma.file.findFirst({
      where: { userId, purpose, status: FileStatus.UPLOADED },
      select: { key: true },
    });
  }

  async completeUserFileUpload(userId: string, fileId: string) {
    const owner = {
      id: fileId,
      userId,
      purpose: { in: Object.values(UserFilePurpose) },
      user: { disabled: false },
    };
    const claim = await this.prisma.file.updateMany({
      where: {
        ...owner,
        status: FileStatus.PENDING,
        createdAt: { gt: new Date(Date.now() - COMPLETE_UPLOAD_WINDOW_MS) },
      },
      data: { status: FileStatus.PROCESSING },
    });
    const file = await this.prisma.file.findFirst({
      where: owner,
      select: { id: true, status: true, key: true, purpose: true, size: true },
    });
    if (!file || !isUserFilePurpose(file.purpose)) throw new FileUploadNotFoundError();
    // UUID lookup accepts mixed case, but storage keys are case-sensitive.
    const { id } = file;
    if (!claim.count) {
      if (file.status === FileStatus.UPLOADED) return { id, key: file.key };
      if (file.status === FileStatus.PROCESSING) throw new FileUploadInProgressError();
      throw new FileUploadNotFoundError();
    }

    // Read the purpose from the claimed row. A caller cannot switch policies after uploading.
    const policy = userFilePolicies[file.purpose];
    const key = publishedUserFileKey(userId, id, policy.outputType);
    try {
      const input = await this.storage.read(file.key, {
        start: 0,
        end: policy.maxBytes,
      });
      if (
        !input ||
        input.size !== file.size ||
        input.size > policy.maxBytes ||
        sniffImageType(input.body.subarray(0, SNIFF_BYTES)) !== policy.inputType
      ) {
        throw new FileContentInvalidError();
      }
      const body = await policy.prepare(input.body);
      await this.storage.write(key, body, {
        contentType: policy.outputType,
        contentLength: body.length,
        cacheControl: USER_FILE_CACHE_CONTROL,
      });
      await this.replace(userId, file.purpose, {
        id,
        key,
        size: body.length,
        mimeType: policy.outputType,
      });
    } catch (error) {
      // Only a still-processing upload can be discarded. The transaction may
      // have committed even if its acknowledgement never reached us.
      const failed = await this.prisma.file.updateMany({
        where: { id, userId, status: FileStatus.PROCESSING },
        data: { status: FileStatus.DELETING },
      });
      if (failed.count) {
        await this.cleanup.removeRetiredUserFile(userId, id, key);
        throw error;
      }
      const committed = await this.prisma.file.findFirst({
        where: { id, userId, purpose: file.purpose, status: FileStatus.UPLOADED, key },
        select: { id: true },
      });
      if (!committed) throw error;
    }
    await this.storage.delete(file.key).catch(() => {
      this.logger.warn(`Pending user file ${id} will be removed by the storage sweep`);
    });
    return { id, key };
  }

  async removeUserFile(userId: string, purpose: UserFilePurpose) {
    if (!isUserFilePurpose(purpose)) throw new FileUploadNotFoundError();
    await this.replace(userId, purpose);
  }

  private async replace(
    userId: string,
    purpose: UserFilePurpose,
    next?: { id: string; key: string; size: number; mimeType: string },
  ) {
    const retired = await this.prisma.$transaction(async (tx) => {
      // Serialize changes to this account only. Never wait on storage inside the transaction.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const current = await tx.file.findFirst({
        where: { userId, purpose, status: FileStatus.UPLOADED },
        select: { id: true, key: true },
      });
      if (current) {
        await tx.file.update({
          where: { id: current.id },
          data: { status: FileStatus.DELETING },
        });
      }
      if (next) {
        await tx.file.update({
          where: { id: next.id, userId, purpose, status: FileStatus.PROCESSING },
          data: {
            key: next.key,
            size: next.size,
            mimeType: next.mimeType,
            status: FileStatus.UPLOADED,
            completedAt: new Date(),
          },
        });
      }
      return current;
    });
    if (retired) await this.cleanup.removeRetiredUserFile(userId, retired.id, retired.key);
  }
}
