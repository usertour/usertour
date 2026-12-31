import { EmailAuthDisabledError } from '@/modules/common/errors/errors';
import { type CanActivate, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class EmailAuthEnabledGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(): boolean {
    if (!this.configService.get<boolean>('auth.email.enabled')) {
      throw new EmailAuthDisabledError();
    }
    return true;
  }
}
