import { emailErrorFields } from '@/modules/email/utils/email-log.util';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import type { SendMagicLinkEmailJobData } from '../types/send-magic-link-email-job-data.type';
import type { SendResetPasswordEmailJobData } from '../types/send-reset-password-email-job-data.type';
import {
  QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS,
  QUEUE_SEND_MAGIC_LINK_EMAIL,
  QUEUE_SEND_RESET_PASSWORD_EMAIL,
} from '../constants/auth-queues.constant';
import { AuthService } from '../services/auth.service';

function emailJobFailure(job: Job, template: 'verify-email' | 'reset-password', error: unknown) {
  return {
    event: 'email.job.failed',
    template,
    attempt: job.attemptsMade + 1,
    maxAttempts: job.opts.attempts || 1,
    ...emailErrorFields(error),
  };
}

@Processor(QUEUE_SEND_MAGIC_LINK_EMAIL)
export class SendMagicLinkEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(SendMagicLinkEmailProcessor.name);

  constructor(private authService: AuthService) {
    super();
  }

  async process(job: Job<SendMagicLinkEmailJobData>) {
    const { sessionId } = job.data;
    try {
      await this.authService.processMagicLinkEmail(sessionId);
    } catch (error) {
      this.logger.error(emailJobFailure(job, 'verify-email', error));
    }
  }
}

@Processor(QUEUE_SEND_RESET_PASSWORD_EMAIL)
export class SendResetPasswordEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(SendResetPasswordEmailProcessor.name);

  constructor(private authService: AuthService) {
    super();
  }

  async process(job: Job<SendResetPasswordEmailJobData>) {
    const { sessionId } = job.data;
    try {
      await this.authService.sendResetPasswordEmailBySessionId(sessionId);
    } catch (error) {
      this.logger.error(emailJobFailure(job, 'reset-password', error));
    }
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
