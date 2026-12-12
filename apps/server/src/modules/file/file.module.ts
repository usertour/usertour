import { FileStorageModule } from '@/modules/file-storage/file-storage.module';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_FILE_EXPIRY } from './constants/file-expiry-queue.constant';
import { FileResolver } from './file.resolver';
import { FileExpiryProcessor } from './processors/file-expiry.processor';
import { FileCleanupService } from './services/file-cleanup.service';
import { FileReferenceService } from './services/file-reference.service';
import { FileService } from './services/file.service';

@Module({
  imports: [
    FileStorageModule,
    BullModule.registerQueue({ name: QUEUE_FILE_EXPIRY, prefix: 'file_cron' }),
  ],
  providers: [
    FileService,
    FileReferenceService,
    FileResolver,
    FileCleanupService,
    FileExpiryProcessor,
  ],
  exports: [FileService, FileReferenceService, FileCleanupService],
})
export class FileModule {}
