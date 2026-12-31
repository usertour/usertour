import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';

import type { AuthService } from '../services/auth.service';
import type { SendMagicLinkEmailJobData } from '../types/send-magic-link-email-job-data.type';
import type { SendResetPasswordEmailJobData } from '../types/send-reset-password-email-job-data.type';
import { SendMagicLinkEmailProcessor, SendResetPasswordEmailProcessor } from './auth.processor';

const buildJob = <T>(data: T): Job<T> =>
  ({
    id: 'job-1',
    data,
    attemptsMade: 0,
    opts: { attempts: 1 },
  }) as unknown as Job<T>;

describe('auth email processors log sanitization', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('SendResetPasswordEmailProcessor never logs the reset sessionId (Code.id)', async () => {
    const authService = {
      sendResetPasswordEmailBySessionId: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthService;
    const processor = new SendResetPasswordEmailProcessor(authService);

    await processor.process(
      buildJob<SendResetPasswordEmailJobData>({ sessionId: 'secret-code-id' }),
    );

    expect(JSON.stringify((Logger.prototype.log as jest.Mock).mock.calls)).not.toContain(
      'secret-code-id',
    );
    expect(JSON.stringify((Logger.prototype.error as jest.Mock).mock.calls)).not.toContain(
      'secret-code-id',
    );
  });

  it('SendResetPasswordEmailProcessor logs sanitized error metadata without sessionId or PII', async () => {
    const authService = {
      sendResetPasswordEmailBySessionId: jest.fn().mockRejectedValue(
        new EmailDeliveryError({
          category: 'transient',
          code: 'ETIMEDOUT',
          command: 'CONN',
          retryable: true,
        }),
      ),
    } as unknown as AuthService;
    const processor = new SendResetPasswordEmailProcessor(authService);

    await processor.process(
      buildJob<SendResetPasswordEmailJobData>({ sessionId: 'secret-code-id' }),
    );

    expect(Logger.prototype.error).toHaveBeenCalledWith({
      event: 'email.job.failed',
      template: 'reset-password',
      attempt: 1,
      maxAttempts: 1,
      category: 'transient',
      code: 'ETIMEDOUT',
      command: 'CONN',
      retryable: true,
    });
    expect(JSON.stringify((Logger.prototype.error as jest.Mock).mock.calls)).not.toContain(
      'secret-code-id',
    );
  });

  it('SendMagicLinkEmailProcessor logs sanitized error metadata without sessionId or raw error text', async () => {
    const authService = {
      processMagicLinkEmail: jest
        .fn()
        .mockRejectedValue(new Error('550 <ada@example.com> secret-register-id')),
    } as unknown as AuthService;
    const processor = new SendMagicLinkEmailProcessor(authService);

    await processor.process(
      buildJob<SendMagicLinkEmailJobData>({ sessionId: 'secret-register-id' }),
    );

    expect(Logger.prototype.error).toHaveBeenCalledWith({
      event: 'email.job.failed',
      template: 'verify-email',
      attempt: 1,
      maxAttempts: 1,
      errorName: 'Error',
    });
    const serialized = JSON.stringify((Logger.prototype.error as jest.Mock).mock.calls);
    expect(serialized).not.toContain('secret-register-id');
    expect(serialized).not.toContain('ada@example.com');
  });
});
