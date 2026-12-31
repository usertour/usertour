import type { ConfigService } from '@nestjs/config';

import { EmailAuthDisabledError } from '@/modules/common/errors/errors';

import { EmailAuthEnabledGuard } from './email-auth-enabled.guard';

describe('EmailAuthEnabledGuard', () => {
  const buildGuard = (enabled: unknown) =>
    new EmailAuthEnabledGuard({
      get: (key: string) => (key === 'auth.email.enabled' ? enabled : undefined),
    } as unknown as ConfigService);

  it('allows requests when auth.email.enabled is true', () => {
    expect(buildGuard(true).canActivate()).toBe(true);
  });

  it.each([false, undefined])(
    'throws EmailAuthDisabledError when auth.email.enabled is %p',
    (v) => {
      expect(() => buildGuard(v).canActivate()).toThrow(EmailAuthDisabledError);
    },
  );
});
