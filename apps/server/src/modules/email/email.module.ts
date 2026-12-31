import { Module } from '@nestjs/common';

import { EmailConfigGuard } from './guards/email-config.guard';
import { EmailService } from './services/email.service';

@Module({
  providers: [EmailService, EmailConfigGuard],
  exports: [EmailService, EmailConfigGuard],
})
export class EmailModule {}
