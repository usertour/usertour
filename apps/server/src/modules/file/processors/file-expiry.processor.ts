import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUE_FILE_EXPIRY } from '../constants/file-expiry-queue.constant';
import { FileCleanupService } from '../services/file-cleanup.service';

@Processor(QUEUE_FILE_EXPIRY)
export class FileExpiryProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(FileExpiryProcessor.name);

  constructor(
    @InjectQueue(QUEUE_FILE_EXPIRY) private readonly queue: Queue,
    private readonly cleanup: FileCleanupService,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'expire-pending-uploads',
        {},
        {
          jobId: 'expire-pending-uploads',
          repeat: { pattern: '35 * * * *' },
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    } catch (error) {
      this.logger.error('Could not schedule pending file expiry', error as Error);
    }
  }

  async process() {
    await this.cleanup.expirePending();
  }
}
