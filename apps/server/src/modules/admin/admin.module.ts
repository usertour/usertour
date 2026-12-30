import { StorageModule } from '@/modules/storage/storage.module';
import { Module } from '@nestjs/common';
import { AdminService } from './services/admin.service';
import { AdminResolver } from './admin.resolver';
import { LicenseModule } from '@/modules/license/license.module';
import { PasswordService } from '@/modules/auth/services/password.service';
import { TeamModule } from '@/modules/team/team.module';

@Module({
  imports: [StorageModule, LicenseModule, TeamModule],
  providers: [AdminService, AdminResolver, PasswordService],
  exports: [AdminService],
})
export class AdminModule {}
