import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { ProjectsModule } from '@/modules/projects/projects.module';
import { StorageModule } from '@/modules/storage/storage.module';

import { LocalFilesController } from './controllers/local-files.controller';
import { FilesResolver } from './files.resolver';
import { FilesService } from './services/files.service';

/**
 * Project files (ADR 0024): uploads, and the route that receives and serves
 * them when they are stored on the local disk.
 */
@Module({
  imports: [StorageModule, ProjectsModule, ConfigModule],
  controllers: [LocalFilesController],
  providers: [FilesService, FilesResolver, PermissionGuard],
  exports: [FilesService],
})
export class FilesModule {}
