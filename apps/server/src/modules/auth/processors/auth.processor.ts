import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import { emailErrorFields } from '@/modules/email/utils/email-log.util';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import type { SendMagicLinkEmailJobData } from '../types/send-magic-link-email-job-data.type';
import type { SendResetPasswordEmailJobData } from '../types/send-reset-password-email-job-data.type';
import {
  QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS,
  QUEUE_SEND_MAGIC_LINK_EMAIL,
  QUEUE_SEND_RESET_PASSWORD_EMAIL,
} from '../constants/auth-queues.constant';
import { AuthService } from '../services/auth.service';
import { AuthEmailService } from '../services/auth-email.service';

async function runEmailJob(
  logger: Logger,
  job: Job,
  template: 'verify-email' | 'reset-password',
  send: () => Promise<void>,
) {
  try {
    await send();
  } catch (error) {
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts || 1;
    const retryable = error instanceof EmailDeliveryError && error.retryable;
    const details = { template, attempt, maxAttempts, ...emailErrorFields(error) };
    // BullMQ persists the thrown message and stack. Never attach the original error.
    const message = `Failed to send ${template} (${details.code ?? details.errorName})`;
    if (retryable && attempt < maxAttempts) {
      logger.warn({ event: 'email.job.retrying', ...details });
      throw new Error(message);
    }
    logger.error({ event: 'email.job.failed', ...details });
    throw new UnrecoverableError(message);
  }
}

@Processor(QUEUE_SEND_MAGIC_LINK_EMAIL)
export class SendMagicLinkEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(SendMagicLinkEmailProcessor.name);

  constructor(private readonly email: AuthEmailService) {
    super();
  }

  async process(job: Job<SendMagicLinkEmailJobData>) {
    return runEmailJob(this.logger, job, 'verify-email', () =>
      this.email.sendMagicLink(job.data.sessionId, job.id),
    );
  }
}

@Processor(QUEUE_SEND_RESET_PASSWORD_EMAIL)
export class SendResetPasswordEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(SendResetPasswordEmailProcessor.name);

  constructor(private readonly email: AuthEmailService) {
    super();
  }

  async process(job: Job<SendResetPasswordEmailJobData>) {
    return runEmailJob(this.logger, job, 'reset-password', () =>
      this.email.sendResetPassword(job.data.sessionId),
    );
  }
}

@Processor(QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS)
export class CleanExpiredRefreshTokensProcessor extends WorkerHost {
  private readonly logger = new Logger(CleanExpiredRefreshTokensProcessor.name);

  constructor(private authService: AuthService) {
    super();
  }

  async process(_job: Job) {
    try {
      await this.authService.cleanExpiredRefreshTokens();
    } catch (error) {
      this.logger.error(`[${QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS}] error: ${error?.stack}`);
    }
  }
}
