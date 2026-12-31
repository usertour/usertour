import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { AuthService } from '../services/auth.service';
import { SendMagicLinkEmailProcessor, SendResetPasswordEmailProcessor } from './auth.processor';

describe('authentication email job logs', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [SendMagicLinkEmailProcessor, 'processMagicLinkEmail', 'verify-email'],
    [SendResetPasswordEmailProcessor, 'sendResetPasswordEmailBySessionId', 'reset-password'],
  ] as const)(
    'keeps credentials and raw errors out of %s logs',
    async (Processor, method, template) => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      // The password reset session ID is itself a bearer credential.
      const sessionId = 'sensitive-session';
      const job = { data: { sessionId }, attemptsMade: 0, opts: { attempts: 0 } } as Job<{
        sessionId: string;
      }>;
      const send = jest.fn().mockRejectedValue(new Error(`recipient@example.com ${sessionId}`));
      const worker = new Processor({ [method]: send } as unknown as AuthService);

      await worker.process(job);

      expect(send).toHaveBeenCalledWith(sessionId);
      expect(log).not.toHaveBeenCalled();
      expect(error.mock.calls).toEqual([
        [{ event: 'email.job.failed', template, errorName: 'Error', attempt: 1, maxAttempts: 1 }],
      ]);
    },
  );

  it('reports the current queue attempt and sanitized SMTP outcome', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const send = jest
      .fn()
      .mockRejectedValue(new EmailDeliveryError('transient', 'EMESSAGE', 'DATA', 451));
    const processor = new SendResetPasswordEmailProcessor({
      sendResetPasswordEmailBySessionId: send,
    } as unknown as AuthService);
    const job = {
      data: { sessionId: 'sensitive-session' },
      attemptsMade: 1,
      opts: { attempts: 3 },
    } as Job<{ sessionId: string }>;
    await processor.process(job);
    expect(error.mock.calls).toEqual([
      [
        {
          event: 'email.job.failed',
          template: 'reset-password',
          attempt: 2,
          maxAttempts: 3,
          errorName: 'EmailDeliveryError',
          category: 'transient',
          code: 'EMESSAGE',
          command: 'DATA',
          responseCode: 451,
          retryable: true,
        },
      ],
    ]);
  });
});
