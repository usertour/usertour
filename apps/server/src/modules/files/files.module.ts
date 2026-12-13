import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { ProjectsModule } from '@/modules/projects/projects.module';
import { StorageModule } from '@/modules/storage/storage.module';

import { QUEUE_FILE_CLEANUP } from './constants/file-cleanup-queue.constant';
import { QUEUE_LEGACY_FILES_BACKFILL } from './constants/legacy-files-backfill-queue.constant';
import { LocalFilesController } from './controllers/local-files.controller';
import { FilesResolver } from './files.resolver';
import { FileCleanupProcessor } from './processors/file-cleanup.processor';
import { LegacyFilesBackfillProcessor } from './processors/legacy-files-backfill.processor';
import { FileCleanupService } from './services/file-cleanup.service';
import { FilesService } from './services/files.service';
import { LegacyFilesService } from './services/legacy-files.service';
import { LegacyFilesBackfillService } from './services/legacy-files-backfill.service';
import { ProjectFilesPurgeService } from './services/project-files-purge.service';

/**
 * Project files (ADR 0024): uploads, the route that receives and serves them
 * when they are stored on the local disk, the cleanup of abandoned uploads,
 * registering files uploaded before files were tracked, and deleting a
 * project's files when it is purged.
 */
@Module({
  imports: [
    StorageModule,
    ProjectsModule,
    ConfigModule,
    BullModule.registerQueue({ name: QUEUE_FILE_CLEANUP, prefix: 'project_cron' }),
    BullModule.registerQueue({ name: QUEUE_LEGACY_FILES_BACKFILL }),
  ],
  controllers: [LocalFilesController],
  providers: [
    FilesService,
    FilesResolver,
    PermissionGuard,
    FileCleanupService,
    FileCleanupProcessor,
    ProjectFilesPurgeService,
    LegacyFilesService,
    LegacyFilesBackfillService,
    LegacyFilesBackfillProcessor,
  ],
  exports: [FilesService],
})
export class FilesModule {}
