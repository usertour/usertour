import { EmailConfigNotSetError } from '@/modules/common/errors/errors';

import type { EmailService } from '../services/email.service';
import { EmailConfigGuard } from './email-config.guard';

describe('EmailConfigGuard', () => {
  it('allows requests when SMTP is configured', () => {
    const guard = new EmailConfigGuard({ isConfigured: true } as unknown as EmailService);
    expect(guard.canActivate()).toBe(true);
  });

  it('throws EmailConfigNotSetError when SMTP is not configured', () => {
    const guard = new EmailConfigGuard({ isConfigured: false } as unknown as EmailService);
    expect(() => guard.canActivate()).toThrow(EmailConfigNotSetError);
  });
});
