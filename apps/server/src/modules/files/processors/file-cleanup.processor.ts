import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { QUEUE_FILE_CLEANUP } from '../constants/file-cleanup-queue.constant';
import { FileCleanupService } from '../services/file-cleanup.service';

/** Removes uploads that were never completed (hourly). */
@Processor(QUEUE_FILE_CLEANUP)
export class FileCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(FileCleanupProcessor.name);

  constructor(private readonly cleanupService: FileCleanupService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const count = await this.cleanupService.cleanAbandonedUploads();
    if (count > 0) {
      this.logger.log(`Removed ${count} abandoned upload(s)`);
    }
  }
}
