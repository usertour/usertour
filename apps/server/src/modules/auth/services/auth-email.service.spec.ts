import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from 'nestjs-prisma';
import type { RedisService } from '@/modules/common/services/redis.service';
import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import type { EmailService } from '@/modules/email/services/email.service';
import { AuthEmailService } from './auth-email.service';

jest.mock('@usertour/emails', () => ({
  renderVerifyEmail: ({ url }) => ({ html: url }),
  renderResetPasswordEmail: ({ url }) => ({ html: url }),
}));

const sessionId = 'test-secret-session';
const address = 'recipient@example.org';
const base = 'https://example.org';

function setup() {
  const record = { email: address, code: 'registration-secret', createdAt: new Date() };
  const code = { user: { email: address, name: 'User' }, expiresAt: new Date(Date.now() + 60_000) };
  const prisma = {
    register: {
      findUnique: jest.fn().mockResolvedValue(record),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    code: { findUnique: jest.fn().mockResolvedValue(code) },
  };
  const lease = {
    renew: jest.fn().mockResolvedValue(true),
    release: jest.fn().mockResolvedValue(undefined),
  };
  const store = new Map<string, string>();
  const reserve = jest.fn(async (key: string, value: string) => {
    if (store.has(key)) return null;
    store.set(key, value);
    return 'OK';
  });
  const redis = {
    acquireLease: jest.fn().mockResolvedValue(lease),
    getClient: () => ({ set: reserve }),
    get: jest.fn(async (key: string) => store.get(key)),
    del: jest.fn(async (key: string) => store.delete(key)),
    setex: jest.fn(async (key: string, _ttl: number, value: string) => store.set(key, value)),
  };
  const send = jest.fn().mockResolvedValue(undefined);
  const service = new AuthEmailService(
    prisma as unknown as PrismaService,
    redis as unknown as RedisService,
    new ConfigService({ app: { homepageUrl: base } }),
    { send } as unknown as EmailService,
  );
  const magic = (jobId = 'job-1') => service.sendMagicLink(sessionId, jobId);
  const reset = () => service.sendResetPassword(sessionId);
  return { record, code, prisma, lease, redis, reserve, send, magic, reset };
}

describe('AuthEmailService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('checks the same reset code and account on every attempt without checking request cooldown', async () => {
    const { prisma, send, reset, redis, reserve } = setup();
    send.mockRejectedValueOnce(new EmailDeliveryError('transient', 'ETIMEDOUT'));
    await expect(reset()).rejects.toMatchObject({ retryable: true });
    expect(redis.del).toHaveBeenCalledTimes(1);
    await reset();
    expect(prisma.code.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.code.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: sessionId, user: { disabled: false, password: { not: null } } },
      }),
    );
    expect(send).toHaveBeenLastCalledWith({
      to: address,
      template: 'reset-password',
      html: `${base}/auth/password-reset/${sessionId}`,
    });
    expect(redis.get).not.toHaveBeenCalled();
    expect(reserve).toHaveBeenCalledWith(
      expect.stringMatching(/^auth-email:reset-password:[a-f0-9]{64}$/),
      'pending',
      'EX',
      60,
      'NX',
    );
    await reset();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('skips missing, replaced or expired reset codes and inactive accounts', async () => {
    const { prisma, code, send, reset } = setup();
    prisma.code.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...code, expiresAt: null })
      .mockResolvedValueOnce({ ...code, expiresAt: new Date() })
      .mockResolvedValueOnce({ ...code, user: { email: null } });
    for (let i = 0; i < 4; i++) await reset();
    expect(send).not.toHaveBeenCalled();
    expect(Logger.prototype.log).toHaveBeenCalledTimes(4);
  });

  it('skips consumed, expired, registered and cooling-down links', async () => {
    const { prisma, record, magic, send, lease } = setup();
    prisma.register.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...record, createdAt: new Date(Date.now() - 3600_000) });
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'registered' });
    prisma.register.findFirst.mockResolvedValue({ updatedAt: new Date() });
    for (let i = 0; i < 4; i++) await magic();
    expect(send).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(2);
    expect(prisma.register.updateMany).not.toHaveBeenCalled();
  });

  it('permits an intentional resend after cooldown but suppresses replay of the same job', async () => {
    const { prisma, record, magic, send } = setup();
    prisma.register.findUnique.mockResolvedValue({ ...record, processed: true });
    prisma.register.findFirst.mockResolvedValue({ updatedAt: new Date(Date.now() - 60_000) });
    await magic();
    jest.advanceTimersByTime(61_000);
    await magic();
    await magic('job-2');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith({
      to: address,
      template: 'verify-email',
      html: `${base}/auth/registration/${record.code}`,
    });
    expect(prisma.register.updateMany).toHaveBeenCalledTimes(2);
  });

  it('keeps the reservation after an uncertain submission even if the job stalls', async () => {
    const { magic, send, redis, lease, prisma } = setup();
    send.mockRejectedValueOnce(new EmailDeliveryError('unknown', 'ECONNRESET'));
    await expect(magic()).rejects.toMatchObject({ code: 'ECONNRESET' });
    await expect(magic()).rejects.toMatchObject({ category: 'unknown' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(redis.del).not.toHaveBeenCalled();
    expect(prisma.register.updateMany).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(2);
  });

  it('never resubmits after SMTP success when saving the cooldown fails', async () => {
    const { magic, send, prisma } = setup();
    prisma.register.updateMany.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(magic()).rejects.toThrow('database unavailable');
    await magic();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('still records the cooldown after acceptance if Redis cannot confirm the marker', async () => {
    const { magic, send, prisma, redis } = setup();
    redis.setex.mockRejectedValueOnce(new Error(sessionId));
    await magic();
    expect(prisma.register.updateMany).toHaveBeenCalledWith({
      where: { id: sessionId },
      data: { processed: true },
    });
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      event: 'email.confirmation.failed',
      template: 'verify-email',
      errorName: 'Error',
      code: undefined,
    });
    await expect(magic()).rejects.toMatchObject({ category: 'unknown' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('skips a link that expires while Redis reserves the send', async () => {
    const { reserve, reset, send } = setup();
    reserve.mockImplementationOnce(async () => {
      jest.advanceTimersByTime(60_000);
      return 'OK';
    });
    await reset();
    expect(send).not.toHaveBeenCalled();
  });

  it('distinguishes a busy lease from a failed or expired lease', async () => {
    const { redis, lease, magic, send } = setup();
    redis.acquireLease.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
    await magic();
    await expect(magic()).rejects.toThrow('offline');
    lease.renew.mockResolvedValueOnce(false);
    await expect(magic()).rejects.toMatchObject({ retryable: true });
    expect(send).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
  });

  it('renews a slow delivery, catches renewal failures and stops the timer on exit', async () => {
    const { magic, lease, send } = setup();
    let complete: () => void;
    send.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    const running = magic();
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    lease.renew.mockRejectedValueOnce(new Error(sessionId));
    await jest.advanceTimersByTimeAsync(41_000);
    expect(lease.renew).toHaveBeenCalledTimes(3);
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      event: 'email.lease.renew_failed',
      errorName: 'Error',
      code: undefined,
    });
    complete();
    await running;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(lease.renew).toHaveBeenCalledTimes(3);
    expect(lease.release).toHaveBeenCalledTimes(1);
  });
});
