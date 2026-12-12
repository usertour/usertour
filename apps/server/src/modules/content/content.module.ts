import { FileModule } from '@/modules/file/file.module';
import { EnvironmentsModule } from '@/modules/environments/environments.module';
import { LocalizationsModule } from '@/modules/localizations/localizations.module';
import { ProjectsModule } from '@/modules/projects/projects.module';
import { CommonModule } from '@/modules/common/common.module';
import { ReferencesModule } from '@/modules/references/references.module';
import { UtilitiesModule } from '@/modules/utilities/utilities.module';
import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { Module } from '@nestjs/common';
import { ContentResolver, VersionFieldsResolver } from './content.resolver';
import { ContentService } from './services/content.service';
import { VersionTranslationService } from './services/version-translation.service';
import { WebSocketModule } from '@/web-socket/web-socket.module';

@Module({
  imports: [
    FileModule,
    ProjectsModule,
    EnvironmentsModule,
    LocalizationsModule,
    WebSocketModule,
    CommonModule,
    UtilitiesModule,
    ReferencesModule,
  ],
  providers: [
    ContentResolver,
    VersionFieldsResolver,
    ContentService,
    VersionTranslationService,
    PermissionGuard,
  ],
  exports: [ContentService, VersionTranslationService],
})
export class ContentModule {}
