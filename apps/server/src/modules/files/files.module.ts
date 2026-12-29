import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { ProjectsModule } from '@/modules/projects/projects.module';
import { StorageModule } from '@/modules/storage/storage.module';

import { QUEUE_FILE_CLEANUP } from './constants/file-cleanup-queue.constant';
import { LocalFilesController } from './controllers/local-files.controller';
import { ProfileAvatarResolver } from './profile-avatar.resolver';
import { ProfileAvatarService } from './services/profile-avatar.service';
import { FilesResolver } from './files.resolver';
import { FileCleanupProcessor } from './processors/file-cleanup.processor';
import { FileCleanupService } from './services/file-cleanup.service';
import { FilesService } from './services/files.service';
import { ProjectFilesPurgeService } from './services/project-files-purge.service';

/**
 * Project files (ADR 0024): uploads, the route that receives and serves them
 * when they are stored on the local disk, the cleanup of abandoned uploads,
 * and deleting a project's files when it is purged.
 */
@Module({
  imports: [
    StorageModule,
    ProjectsModule,
    ConfigModule,
    BullModule.registerQueue({ name: QUEUE_FILE_CLEANUP, prefix: 'project_cron' }),
  ],
  controllers: [LocalFilesController],
  providers: [
    FilesService,
    FilesResolver,
    ProfileAvatarResolver,
    ProfileAvatarService,
    PermissionGuard,
    FileCleanupService,
    FileCleanupProcessor,
    ProjectFilesPurgeService,
  ],
  exports: [FilesService],
})
export class FilesModule {}
