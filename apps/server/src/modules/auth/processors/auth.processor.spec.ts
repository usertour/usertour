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
      const job = { data: { sessionId } } as Job<{ sessionId: string }>;
      const send = jest.fn().mockRejectedValue(new Error(`recipient@example.com ${sessionId}`));
      const worker = new Processor({ [method]: send } as unknown as AuthService);

      await worker.process(job);

      expect(send).toHaveBeenCalledWith(sessionId);
      expect(log).not.toHaveBeenCalled();
      expect(error.mock.calls).toEqual([[{ event: 'email.job.failed', template }]]);
    },
  );
});
