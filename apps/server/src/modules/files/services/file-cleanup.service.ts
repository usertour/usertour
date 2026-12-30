import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { FileStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from 'nestjs-prisma';

import { StorageService } from '@/modules/storage/services/storage.service';

import { QUEUE_FILE_CLEANUP } from '../constants/file-cleanup-queue.constant';
import { ABANDONED_UPLOAD_AGE_MS } from '../constants/file-upload.constant';
import {
  PENDING_FILES_PREFIX,
  pendingFileKey,
  publishedFilePrefix,
  publishedUserFilePrefix,
} from '../utils/file-key.util';

const BATCH_SIZE = 200;
/** Bounds one run; the next hourly run picks up whatever is left. */
const MAX_BATCHES_PER_RUN = 25;

type AbandonedUpload = {
  id: string;
  key: string;
  projectId: string | null;
  userId: string | null;
  status: FileStatus;
};

/**
 * Removes uploads that were never completed: their pending object, anything
 * published for them before the request died, then the row. Only rows far
 * older than completeFileUpload accepts, so no request can still be working
 * on one. Also retries retired user files immediately and sweeps what is
 * left in `pending/` from before that age.
 */
@Injectable()
export class FileCleanupService implements OnModuleInit {
  private readonly logger = new Logger(FileCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(QUEUE_FILE_CLEANUP) private readonly cleanupQueue: Queue,
  ) {}

  // Same cron pattern as the other maintenance jobs: BullMQ repeatable with a
  // fixed jobId so it fires once per cluster; scheduling failure must not
  // block app boot.
  async onModuleInit() {
    try {
      await this.cleanupQueue.add(
        'clean-abandoned-uploads',
        {},
        {
          repeat: { pattern: '45 * * * *' }, // hourly at :45
          jobId: 'clean-abandoned-uploads',
          removeOnComplete: true,
          removeOnFail: false,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      );
    } catch (error) {
      this.logger.error(`Failed to schedule abandoned upload cleanup job: ${error}`);
    }
  }

  async cleanAbandonedUploads(now: Date = new Date()): Promise<number> {
    if (!this.storage.isEnabled()) {
      return 0;
    }
    const before = new Date(now.getTime() - ABANDONED_UPLOAD_AGE_MS);
    // Skipped for the rest of the run, so a file that keeps failing can't
    // be picked again and again.
    const failed: string[] = [];
    let removed = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const rows = await this.prisma.file.findMany({
        where: {
          OR: [
            {
              status: { in: [FileStatus.PENDING, FileStatus.PROCESSING] },
              createdAt: { lt: before },
            },
            { status: FileStatus.DELETING },
          ],
          legacy: false,
          id: { notIn: failed },
        },
        select: { id: true, key: true, projectId: true, userId: true, status: true },
        orderBy: { createdAt: 'asc' },
        take: BATCH_SIZE,
      });
      for (const row of rows) {
        try {
          removed += await this.remove(row);
        } catch (error) {
          failed.push(row.id);
          this.logger.warn(`Couldn't clean up abandoned upload ${row.id}: ${error}`);
        }
      }
      if (rows.length < BATCH_SIZE) {
        break;
      }
    }
    await this.sweepPending(before);
    return removed;
  }

  /**
   * Whatever is still in `pending/` after a day no upload can use: a write a
   * crash cut short, or the pending copy of a published file that couldn't
   * be deleted after publishing. Only the local driver needs this; on S3 the
   * bucket's lifecycle rule expires them.
   */
  private async sweepPending(before: Date): Promise<void> {
    try {
      const swept = await this.storage.deleteOlderThan(PENDING_FILES_PREFIX, before);
      if (swept > 0) {
        this.logger.log(`Removed ${swept} stale pending uploads`);
      }
    } catch (error) {
      this.logger.warn(`Couldn't sweep stale pending uploads: ${error}`);
    }
  }

  async removeRetiredUserFile(userId: string, id: string, key: string) {
    try {
      await this.remove({ id, key, userId, projectId: null, status: FileStatus.DELETING });
    } catch (error) {
      this.logger.warn(`Could not remove user file ${id}; cleanup will retry: ${error}`);
    }
  }

  private async remove(upload: AbandonedUpload): Promise<number> {
    const pending = pendingFileKey(upload.id);
    if (upload.userId) {
      // A failure under pending/ must never block removal of a public photo.
      // Keep the row for retry until both operations have succeeded.
      const prefix = publishedUserFilePrefix(upload.userId, upload.id);
      // An interrupted publish can leave an object before its final key is recorded.
      const published = upload.key.startsWith(prefix)
        ? this.storage.delete(upload.key)
        : this.storage.deletePrefix(prefix);
      const results = await Promise.allSettled([published, this.storage.delete(pending)]);
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason;
      }
    } else {
      await this.storage.delete(pending);
      if (upload.projectId) {
        await this.storage.deletePrefix(publishedFilePrefix(upload.projectId, upload.id));
      }
    }
    const { count } = await this.prisma.file.deleteMany({
      where: { id: upload.id, status: upload.status },
    });
    return count;
  }
}
