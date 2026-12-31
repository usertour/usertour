import { type CanActivate, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { EmailAuthDisabledError } from '@/modules/common/errors/errors';

@Injectable()
export class EmailAuthEnabledGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(): boolean {
    const enabled = this.configService.get<boolean>('auth.email.enabled');
    if (!enabled) {
      throw new EmailAuthDisabledError();
    }
    return true;
  }
}
