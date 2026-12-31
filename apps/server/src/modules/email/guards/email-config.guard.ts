import { EmailConfigNotSetError } from '@/modules/common/errors/errors';
import { type CanActivate, Injectable } from '@nestjs/common';
import { EmailService } from '../services/email.service';

@Injectable()
export class EmailConfigGuard implements CanActivate {
  constructor(private readonly emailService: EmailService) {}

  canActivate(): boolean {
    if (!this.emailService.isConfigured) {
      throw new EmailConfigNotSetError();
    }
    return true;
  }
}
