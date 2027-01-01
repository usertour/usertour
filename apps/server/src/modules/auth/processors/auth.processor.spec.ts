import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { Logger } from '@nestjs/common';
import { DelayedError, type Job, UnrecoverableError } from 'bullmq';
import type { AuthEmailService } from '../services/auth-email.service';
import { SendMagicLinkEmailProcessor, SendResetPasswordEmailProcessor } from './auth.processor';

const sessionId = 'sensitive-session';
const job = (attemptsMade: number, attempts = 3) =>
  ({ id: '42', data: { sessionId }, attemptsMade, opts: { attempts } }) as Job<{
    sessionId: string;
  }>;

describe('registration lease contention', () => {
  const retryAt = 123456789;
  const worker = new SendMagicLinkEmailProcessor({
    sendMagicLink: async () => ({ retryAt }),
  } as unknown as AuthEmailService);

  it('delays with the worker token even on the last SMTP attempt', async () => {
    const active = job(2);
    active.attemptsStarted = 3;
    active.moveToDelayed = jest.fn().mockResolvedValue(undefined);
    await expect(worker.process(active, 'worker-token')).rejects.toBeInstanceOf(DelayedError);
    expect(active.moveToDelayed).toHaveBeenCalledWith(retryAt, 'worker-token');
  });

  it('fails visibly after repeated deferrals instead of delaying indefinitely', async () => {
    const active = job(0);
    active.attemptsStarted = 13;
    active.moveToDelayed = jest.fn();
    await expect(worker.process(active, 'token')).rejects.toThrow('EMAIL_LEASE_WAIT_EXHAUSTED');
    expect(active.moveToDelayed).not.toHaveBeenCalled();
  });
});

describe.each([
  [SendMagicLinkEmailProcessor, 'sendMagicLink', 'verify-email'],
  [SendResetPasswordEmailProcessor, 'sendResetPassword', 'reset-password'],
] as const)('%s', (Processor, method, template) => {
  const send = jest.fn();
  const worker = new Processor({ [method]: send } as unknown as AuthEmailService);

  beforeEach(() => {
    send.mockReset();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('completes a delivered or skipped job', async () => {
    await expect(worker.process(job(0))).resolves.toBeUndefined();
    expect(send.mock.calls[0]).toEqual(
      template === 'verify-email' ? [sessionId, '42'] : [sessionId],
    );
    expect(Logger.prototype.error).not.toHaveBeenCalled();
  });

  it('lets BullMQ retry a transient failure with a safe reason', async () => {
    send.mockRejectedValue(new EmailDeliveryError('transient', 'EMESSAGE', 'DATA', 451));
    const result = worker.process(job(1));
    await expect(result).rejects.toThrow('EMESSAGE');
    await expect(result).rejects.not.toBeInstanceOf(UnrecoverableError);
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      event: 'email.job.retrying',
      template,
      attempt: 2,
      maxAttempts: 3,
      errorName: 'EmailDeliveryError',
      category: 'transient',
      code: 'EMESSAGE',
      command: 'DATA',
      responseCode: 451,
      retryable: true,
    });
    expect(Logger.prototype.error).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown', 'ECONNRESET', 1],
    ['permanent', 'EAUTH', 1],
    ['transient', 'ETIMEDOUT', 3],
  ] as const)('stops on %s failure %s at attempt %i', async (category, code, attempt) => {
    send.mockRejectedValue(new EmailDeliveryError(category, code));
    await expect(worker.process(job(attempt - 1))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email.job.failed',
        template,
        attempt,
        maxAttempts: 3,
        category,
        code,
      }),
    );
    expect(Logger.prototype.warn).not.toHaveBeenCalled();
  });

  it('keeps raw exceptions out of logs and persisted BullMQ errors for legacy jobs', async () => {
    send.mockRejectedValue(new Error(`recipient@example.com ${sessionId}`));
    const result = worker.process(job(0, 0));
    await expect(result).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(result).rejects.toMatchObject({
      message: `Failed to send ${template} (Error)`,
      stack: expect.not.stringMatching(/recipient@example|sensitive-session/),
    });
    expect(Logger.prototype.error).toHaveBeenCalledWith({
      event: 'email.job.failed',
      template,
      errorName: 'Error',
      attempt: 1,
      maxAttempts: 1,
    });
  });
});
