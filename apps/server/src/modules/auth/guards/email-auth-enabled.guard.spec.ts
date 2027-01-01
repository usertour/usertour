import { ConfigService } from '@nestjs/config';
import { EmailAuthEnabledGuard } from './email-auth-enabled.guard';

describe('EmailAuthEnabledGuard', () => {
  it('checks only the authentication switch', () => {
    const guard = new EmailAuthEnabledGuard(
      new ConfigService({ auth: { email: { enabled: true } } }),
    );
    expect(guard.canActivate()).toBe(true);
  });

  it.each([false, undefined])(
    'rejects disabled email authentication even with SMTP (%s)',
    (enabled) => {
      const config = new ConfigService({ auth: { email: { enabled } }, email: { host: 'smtp' } });
      expect(() => new EmailAuthEnabledGuard(config).canActivate()).toThrow(
        expect.objectContaining({ code: 'E0085' }),
      );
    },
  );
});
