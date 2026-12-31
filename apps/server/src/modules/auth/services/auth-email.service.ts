import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';
import { renderResetPasswordEmail, renderVerifyEmail } from '@usertour/emails';
import { RedisService } from '@/modules/common/services/redis.service';
import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { EmailService } from '@/modules/email/services/email.service';
import type { SendEmailInput } from '@/modules/email/types/send-email-input.type';
import { emailErrorFields } from '@/modules/email/utils/email-log.util';
import { EMAIL_COOLDOWN_SECONDS, REGISTER_REUSE_WINDOW_MS } from '../constants/auth-email.constant';

const LEASE_SECONDS = 60;
const RENEW_MS = 20_000;

@Injectable()
export class AuthEmailService {
  private readonly logger = new Logger(AuthEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly email: EmailService,
  ) {}

  private skip(template: SendEmailInput['template'], reason: string) {
    this.logger.log({ event: 'email.send.skipped', template, reason });
  }

  async sendResetPassword(sessionId: string) {
    // The request already consumed the cooldown. A replacement or a successful
    // password reset deletes the original Code, so always look up this exact id.
    const code = await this.prisma.code.findUnique({
      where: { id: sessionId, user: { disabled: false, password: { not: null } } },
      select: { expiresAt: true, user: { select: { email: true, name: true } } },
    });
    if (!code?.user.email) return this.skip('reset-password', 'missing_or_inactive');
    if (!code.expiresAt || code.expiresAt.getTime() <= Date.now()) {
      return this.skip('reset-password', 'expired');
    }

    const url = `${this.config.get('app.homepageUrl')}/auth/password-reset/${sessionId}`;
    await this.sendOnce(sessionId, code.expiresAt.getTime(), {
      template: 'reset-password',
      to: code.user.email,
      ...renderResetPasswordEmail({ name: code.user.name, url }),
    });
  }

  async sendMagicLink(sessionId: string, jobId: string) {
    const record = await this.prisma.register.findUnique({ where: { id: sessionId } });
    if (!record) return this.skip('verify-email', 'missing_or_consumed');
    const expiresAt = record.createdAt.getTime() + REGISTER_REUSE_WINDOW_MS;
    if (expiresAt <= Date.now()) return this.skip('verify-email', 'expired');

    // Share the existing per-address lock key with older workers during rollout.
    const hash = createHash('md5').update(record.email).digest('hex');
    const lease = await this.redis.acquireLease(`magic-link-email:${hash}`, LEASE_SECONDS);
    if (!lease) return this.skip('verify-email', 'lock_unavailable');

    let timer: NodeJS.Timeout | undefined;
    try {
      const [user, lastSent] = await Promise.all([
        this.prisma.user.findUnique({ where: { email: record.email }, select: { id: true } }),
        this.prisma.register.findFirst({
          where: { email: record.email, processed: true },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
      ]);
      if (user) return this.skip('verify-email', 'already_registered');
      if (lastSent && Date.now() - lastSent.updatedAt.getTime() < EMAIL_COOLDOWN_SECONDS * 1000) {
        return this.skip('verify-email', 'cooldown');
      }
      if (!(await lease.renew())) throw new EmailDeliveryError('transient', 'EMAIL_LEASE_LOST');
      timer = setInterval(async () => {
        try {
          if (!(await lease.renew())) {
            clearInterval(timer);
            this.logger.warn({ event: 'email.lease.lost', template: 'verify-email' });
          }
        } catch (error) {
          this.logger.warn({ event: 'email.lease.renew_failed', ...emailErrorFields(error) });
        }
      }, RENEW_MS);
      timer.unref();

      // A manual resend reuses this Register id but has its own BullMQ job.
      const url = `${this.config.get('app.homepageUrl')}/auth/registration/${record.code}`;
      const sent = await this.sendOnce(`${sessionId}:${jobId}`, expiresAt, {
        template: 'verify-email',
        to: record.email,
        ...renderVerifyEmail({ url }),
      });
      if (sent) {
        await this.prisma.register.updateMany({
          where: { id: sessionId },
          data: { processed: true },
        });
      }
    } finally {
      clearInterval(timer);
      await lease.release().catch((error) => {
        this.logger.warn({ event: 'email.lease.release_failed', ...emailErrorFields(error) });
      });
    }
  }

  // Reserve before submission so a stalled job cannot repeat a potentially
  // accepted message. Only a definite transient rejection permits another send.
  private async sendOnce(identity: string, expiresAt: number, input: SendEmailInput) {
    const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
    if (ttl <= 0) return this.skip(input.template, 'expired');
    const digest = createHash('sha256').update(identity).digest('hex');
    const key = `auth-email:${input.template}:${digest}`;
    const reserved = await this.redis.getClient().set(key, 'pending', 'EX', ttl, 'NX');
    if (!reserved) {
      if ((await this.redis.get(key)) === 'sent') return this.skip(input.template, 'already_sent');
      throw new EmailDeliveryError('unknown', 'SMTP_SUBMISSION_UNCONFIRMED');
    }
    // A slow Redis round trip can outlast the remaining lifetime of the link.
    if (Date.now() >= expiresAt) return this.skip(input.template, 'expired');
    try {
      await this.email.send(input);
    } catch (error) {
      if (error instanceof EmailDeliveryError && error.retryable) await this.redis.del(key);
      throw error;
    }
    // The pending marker still blocks replay. A failed confirmation must not
    // turn an accepted message into another attempt or prevent the DB cooldown.
    await this.redis.setex(key, ttl, 'sent').catch((error) => {
      this.logger.warn({
        event: 'email.confirmation.failed',
        template: input.template,
        ...emailErrorFields(error),
      });
    });
    return true;
  }
}
