import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { BaseError } from '@/modules/common/errors/base-error';
import { EmailDeliveryError } from '@/modules/email/errors/email-delivery.error';
import type { EmailTemplate } from '@/modules/email/types/email-template.type';

import {
  QUEUE_CLEAN_EXPIRED_REFRESH_TOKENS,
  QUEUE_SEND_MAGIC_LINK_EMAIL,
  QUEUE_SEND_RESET_PASSWORD_EMAIL,
} from '../constants/auth-queues.constant';
import { AuthService } from '../services/auth.service';
import type { SendMagicLinkEmailJobData } from '../types/send-magic-link-email-job-data.type';
import type { SendResetPasswordEmailJobData } from '../types/send-reset-password-email-job-data.type';

const buildSanitizedJobErrorLog = (
  template: EmailTemplate,
  job: Job,
  error: unknown,
): Record<string, unknown> => {
  const base: Record<string, unknown> = {
    event: 'email.job.failed',
    template,
    attempt: job.attemptsMade + 1,
    maxAttempts: job.opts.attempts ?? 1,
  };
  if (error instanceof EmailDeliveryError) {
    return {
      ...base,
      category: error.category,
      code: error.code,
      ...(error.command !== undefined ? { command: error.command } : {}),
      ...(error.responseCode !== undefined ? { responseCode: error.responseCode } : {}),
      retryable: error.retryable,
    };
  }
  if (error instanceof BaseError) {
    return { ...base, code: error.code, retryable: false };
  }
  return {
    ...base,
    errorName: error instanceof Error ? error.name : 'UnknownError',
  };
};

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
      this.logger.error(buildSanitizedJobErrorLog('verify-email', job, error));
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
      // Never log sessionId — it is the password reset bearer token (Code.id).
      await this.authService.sendResetPasswordEmailBySessionId(sessionId);
    } catch (error) {
      this.logger.error(buildSanitizedJobErrorLog('reset-password', job, error));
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
