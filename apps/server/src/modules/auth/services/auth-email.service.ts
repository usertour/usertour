import { createHash, randomUUID } from 'node:crypto';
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
import {
  CONFIRM_MAGIC_LINK_COOLDOWN,
  RESERVE_MAGIC_LINK,
} from '../constants/magic-link-reservation.constant';

const LEASE_SECONDS = 60;
const RENEW_MS = 20_000;
const MAX_RECHECK_MS = 10_000;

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

  private async defer(key: string, expiresAt: number) {
    const remaining = await this.redis.getClient().pttl(key);
    // Recheck long leases early. The holder may finish well before the TTL.
    const wait =
      remaining === -1 ? MAX_RECHECK_MS : Math.min(MAX_RECHECK_MS, Math.max(0, remaining));
    const jitter = 250 + Math.floor(Math.random() * 500);
    return { retryAt: Math.min(expiresAt, Date.now() + wait + jitter) };
  }

  async sendMagicLink(sessionId: string, jobId: string) {
    const record = await this.prisma.register.findUnique({ where: { id: sessionId } });
    if (!record) return this.skip('verify-email', 'missing_or_consumed');
    const expiresAt = record.createdAt.getTime() + REGISTER_REUSE_WINDOW_MS;
    if (expiresAt <= Date.now()) return this.skip('verify-email', 'expired');

    // Share the existing per-address lock key with older workers during rollout.
    const hash = createHash('md5').update(record.email).digest('hex');
    const leaseKey = `magic-link-email:${hash}`;
    const lease = await this.redis.acquireLease(leaseKey, LEASE_SECONDS);
    if (!lease) return this.defer(leaseKey, expiresAt);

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
      const sent = await this.sendOnce(
        `${sessionId}:${jobId}`,
        expiresAt,
        { template: 'verify-email', to: record.email, ...renderVerifyEmail({ url }) },
        `auth-email:verify-email:cooldown:${hash}`,
      );
      if (sent !== true) return sent;
      await this.prisma.register.updateMany({
        where: { id: sessionId },
        data: { processed: true },
      });
    } finally {
      clearInterval(timer);
      await lease.release().catch((error) => {
        this.logger.warn({ event: 'email.lease.release_failed', ...emailErrorFields(error) });
      });
    }
  }

  private async reserve(key: string, ttl: number, cooldownKey?: string, owner?: string) {
    const client = this.redis.getClient();
    if (cooldownKey) {
      return client.eval(
        RESERVE_MAGIC_LINK,
        2,
        key,
        cooldownKey,
        ttl,
        owner,
        EMAIL_COOLDOWN_SECONDS,
      );
    }
    const added = await client.set(key, 'pending', 'EX', ttl, 'NX');
    return added ? 'reserved' : this.redis.get(key);
  }

  private async confirmCooldown(key: string, owner: string) {
    try {
      await this.redis
        .getClient()
        .eval(CONFIRM_MAGIC_LINK_COOLDOWN, 1, key, owner, EMAIL_COOLDOWN_SECONDS);
    } catch (error) {
      // Keep the initial reservation and still try to record acceptance in Postgres.
      this.logger.warn({ event: 'email.cooldown.confirmation_failed', ...emailErrorFields(error) });
    }
  }

  // Reset jobs only need the per-code reservation. Registration additionally
  // guards the address across distinct jobs, even if Postgres cannot record success.
  private async sendOnce(
    identity: string,
    expiresAt: number,
    input: SendEmailInput,
    cooldownKey?: string,
  ) {
    const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
    if (ttl <= 0) return this.skip(input.template, 'expired');
    const digest = createHash('sha256').update(identity).digest('hex');
    const key = `auth-email:${input.template}:${digest}`;
    const owner = cooldownKey && randomUUID();
    const state = await this.reserve(key, ttl, cooldownKey, owner);
    if (state === 'busy') return this.defer(cooldownKey, expiresAt);
    if (state === 'cooldown') return this.skip(input.template, 'cooldown');
    if (state === 'sent') return this.skip(input.template, 'already_sent');
    if (state !== 'reserved') {
      throw new EmailDeliveryError('unknown', 'SMTP_SUBMISSION_UNCONFIRMED');
    }
    // A slow Redis round trip can outlast the remaining lifetime of the link.
    if (Date.now() >= expiresAt) {
      if (cooldownKey) await this.redis.releaseLock(cooldownKey, owner);
      return this.skip(input.template, 'expired');
    }
    try {
      await this.email.send(input);
    } catch (error) {
      if (cooldownKey) {
        if (error instanceof EmailDeliveryError && error.category !== 'unknown') {
          await this.redis.releaseLock(cooldownKey, owner);
        } else {
          await this.confirmCooldown(cooldownKey, owner);
        }
      }
      if (error instanceof EmailDeliveryError && error.retryable) await this.redis.del(key);
      throw error;
    }
    if (cooldownKey) await this.confirmCooldown(cooldownKey, owner);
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
