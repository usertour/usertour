import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ProjectsResolver } from './projects.resolver';
import { ProjectsService } from './services/projects.service';
import { ProjectDeletionService } from './services/project-deletion.service';
import { ProjectPurgeService } from './services/project-purge.service';
import { ProjectPurgeProcessor } from './processors/project-purge.processor';
import { QUEUE_PROJECT_PURGE } from './constants/project-purge-queue.constant';
import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { LicenseModule } from '@/modules/license/license.module';
import { EmailModule } from '@/modules/email/email.module';
import { CommonModule } from '@/modules/common/common.module';

@Module({
  imports: [
    LicenseModule,
    CommonModule,
    EmailModule,
    BullModule.registerQueue({ name: QUEUE_PROJECT_PURGE, prefix: 'project_cron' }),
  ],
  providers: [
    ProjectsResolver,
    ProjectsService,
    ProjectDeletionService,
    ProjectPurgeService,
    ProjectPurgeProcessor,
    PermissionGuard,
  ],
  exports: [ProjectsService],
})
export class ProjectsModule {}
