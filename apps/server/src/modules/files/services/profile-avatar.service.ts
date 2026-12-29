import { Injectable, Logger } from '@nestjs/common';
import { FileStatus } from '@prisma/client';
import { AVATAR_CROP_SIZE, MAX_AVATAR_BYTES } from '@usertour/constants';
import { PrismaService } from 'nestjs-prisma';
import sharp from 'sharp';

import {
  FileContentInvalidError,
  FileUploadInProgressError,
  FileUploadNotFoundError,
} from '@/modules/common/errors/errors';
import { StorageService } from '@/modules/storage/services/storage.service';

import { COMPLETE_UPLOAD_WINDOW_MS } from '../constants/file-upload.constant';
import {
  AVATAR_CACHE_CONTROL,
  AVATAR_PURPOSE,
  avatarFiles,
  avatarKey,
} from '../utils/avatar-file.util';
import { pendingFileKey } from '../utils/file-key.util';
import { SNIFF_BYTES, sniffImageType } from '../utils/sniff-image-type.util';
import { FileCleanupService } from './file-cleanup.service';

@Injectable()
export class ProfileAvatarService {
  private readonly logger = new Logger(ProfileAvatarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly cleanup: FileCleanupService,
  ) {}

  async complete(userId: string, id: string) {
    const owner = { id, userId, purpose: AVATAR_PURPOSE };
    const claim = await this.prisma.file.updateMany({
      where: {
        ...owner,
        status: FileStatus.PENDING,
        createdAt: { gt: new Date(Date.now() - COMPLETE_UPLOAD_WINDOW_MS) },
      },
      data: { status: FileStatus.PROCESSING },
    });
    if (!claim.count) {
      const file = await this.prisma.file.findFirst({ where: owner, select: { status: true } });
      if (file?.status === FileStatus.UPLOADED) return;
      if (file?.status === FileStatus.PROCESSING) throw new FileUploadInProgressError();
      throw new FileUploadNotFoundError();
    }

    try {
      const input = await this.storage.read(pendingFileKey(id), {
        start: 0,
        end: MAX_AVATAR_BYTES,
      });
      if (
        !input ||
        input.size > MAX_AVATAR_BYTES ||
        sniffImageType(input.body.subarray(0, SNIFF_BYTES)) !== 'image/png'
      ) {
        throw new FileContentInvalidError();
      }
      const image = await this.encode(input.body);
      const key = avatarKey(userId, id);
      await this.storage.write(key, image, {
        contentType: 'image/webp',
        contentLength: image.length,
        cacheControl: AVATAR_CACHE_CONTROL,
      });
      await this.replace(userId, { id, key, size: image.length });
    } catch (error) {
      // A lost database acknowledgement must never delete a committed avatar.
      const failed = await this.prisma.file.updateMany({
        where: { ...owner, status: FileStatus.PROCESSING },
        data: { status: FileStatus.DELETING },
      });
      if (failed.count) await this.cleanup.removeRetiredAvatar(userId, id);
      throw error;
    }
    await this.storage.delete(pendingFileKey(id)).catch(() => {
      this.logger.warn(`Pending avatar ${id} will be removed by the storage sweep`);
    });
  }

  // Only the small, square crop reaches the server. Decoding and re-encoding
  // also drops metadata and any bytes appended to the image.
  private async encode(bytes: Buffer): Promise<Buffer> {
    try {
      const image = sharp(bytes, { limitInputPixels: AVATAR_CROP_SIZE ** 2, failOn: 'warning' });
      const { width, height, format } = await image.metadata();
      if (format !== 'png' || !width || width !== height || width > AVATAR_CROP_SIZE) {
        throw new FileContentInvalidError();
      }
      return await image.resize(256, 256).webp({ quality: 88 }).toBuffer();
    } catch {
      throw new FileContentInvalidError();
    }
  }

  async remove(userId: string) {
    await this.replace(userId);
  }

  private async replace(userId: string, next?: { id: string; key: string; size: number }) {
    const retired = await this.prisma.$transaction(async (tx) => {
      // Serialize changes to this account only. Never wait on storage inside the transaction.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const current = await tx.file.findFirst({
        where: { userId, ...avatarFiles.where },
        select: { id: true },
      });
      if (current) {
        await tx.file.update({
          where: { id: current.id },
          data: { status: FileStatus.DELETING },
        });
      }
      if (next) {
        await tx.file.update({
          where: { id: next.id, userId, status: FileStatus.PROCESSING },
          data: {
            key: next.key,
            size: next.size,
            mimeType: 'image/webp',
            status: FileStatus.UPLOADED,
            completedAt: new Date(),
          },
        });
      }
      return current;
    });
    if (retired) await this.cleanup.removeRetiredAvatar(userId, retired.id);
  }
}
