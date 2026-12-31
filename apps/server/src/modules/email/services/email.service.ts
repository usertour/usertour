import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configureEmailBranding } from '@usertour/emails';
import { type Transporter, createTransport } from 'nodemailer';

import { EmailConfigNotSetError } from '@/modules/common/errors/errors';

import { EmailDeliveryError } from '../errors/email-delivery.error';
import type { EmailConfig } from '../types/email-config.type';
import type { SendEmailInput } from '../types/send-email-input.type';
import {
  buildEmailTransportOptions,
  isEmailConfigured,
  isValidMailboxAddress,
} from '../utils/email-config.util';
import { toEmailDeliveryError } from '../utils/email-error.util';

/**
 * Shared SMTP sender backed by a single pooled Nodemailer transport.
 *
 * - `send()` throws `EmailDeliveryError` (classified & sanitized) on transport
 *   failure or `EmailConfigNotSetError` when SMTP is disabled.
 * - `sendOrLog()` is the best-effort variant for notifications that must never
 *   break their caller: it skips when SMTP is disabled and swallows delivery
 *   failures after structured logging.
 */
@Injectable()
export class EmailService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(EmailService.name);
  private readonly config: EmailConfig;
  private transporter?: Transporter;
  /**
   * Set once the pool is closed. Nodemailer's pooled transport answers a send
   * after `close()` by returning false without ever calling back, so the
   * promise would never settle and a job caught mid-send would hang until
   * SIGKILL. Turning post-shutdown sends into a transient `EmailDeliveryError`
   * lets callers/queues retry cleanly after restart.
   */
  private closed = false;

  constructor(private readonly configService: ConfigService) {
    this.config = this.configService.get<EmailConfig>('email') as EmailConfig;

    // Every template rendered in this process shows the wordmark that ships
    // with the web app's static images. With no origin configured the
    // templates fall back to a text wordmark.
    const appUrl = (this.configService.get<string>('app.homepageUrl') ?? '').replace(/\/$/, '');
    configureEmailBranding({
      logoUrl: appUrl ? `${appUrl}/images/email-logo.png` : undefined,
    });
  }

  onModuleInit(): void {
    if (!this.config) {
      return;
    }

    if (this.config.status === 'invalid') {
      this.logger.error({
        event: 'email.config.invalid',
        problems: this.config.problems,
      });
      throw new Error(`Invalid email configuration: ${this.config.problems.join('; ')}`);
    }

    for (const warning of this.config.warnings) {
      this.logger.warn({
        event: 'email.config.warning',
        reason: warning.reason,
        field: warning.field,
      });
    }
  }

  get isConfigured(): boolean {
    return isEmailConfigured(this.config);
  }

  private getTransporter(): Transporter {
    if (!this.isConfigured) {
      throw new EmailConfigNotSetError();
    }
    if (this.closed) {
      throw new EmailDeliveryError({
        category: 'transient',
        code: 'SMTP_TRANSPORT_CLOSED',
        retryable: true,
      });
    }
    this.transporter ??= createTransport(buildEmailTransportOptions(this.config));
    return this.transporter;
  }

  onApplicationShutdown(): void {
    this.closed = true;
    this.transporter?.close();
  }

  private logDeliveryError(
    template: SendEmailInput['template'],
    error: EmailDeliveryError,
    durationMs: number,
  ): void {
    this.logger.error({
      event: error.category === 'unknown' ? 'email.send.unknown' : 'email.send.failed',
      template,
      host: this.config?.host ?? '',
      port: this.config?.port ?? 0,
      category: error.category,
      code: error.code,
      ...(error.command !== undefined ? { command: error.command } : {}),
      ...(error.responseCode !== undefined ? { responseCode: error.responseCode } : {}),
      retryable: error.retryable,
      durationMs,
    });
  }

  async send(input: SendEmailInput) {
    if (!this.isConfigured) {
      throw new EmailConfigNotSetError();
    }

    const from = input.from !== undefined ? input.from.trim() : this.config.sender;
    if (input.from !== undefined && !isValidMailboxAddress(input.from)) {
      const error = new EmailDeliveryError({
        category: 'permanent',
        code: 'INVALID_HEADER',
        retryable: false,
      });
      this.logDeliveryError(input.template, error, 0);
      throw error;
    }

    const replyToRaw = input.replyTo !== undefined ? input.replyTo : this.config.replyTo;
    if (
      input.replyTo !== undefined &&
      input.replyTo !== '' &&
      !isValidMailboxAddress(input.replyTo)
    ) {
      const error = new EmailDeliveryError({
        category: 'permanent',
        code: 'INVALID_HEADER',
        retryable: false,
      });
      this.logDeliveryError(input.template, error, 0);
      throw error;
    }
    const replyTo = replyToRaw.trim();

    const startedAt = Date.now();
    try {
      const result = await this.getTransporter().sendMail({
        from,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(replyTo ? { replyTo } : {}),
      });

      this.logger.log({
        event: 'email.send.success',
        template: input.template,
        host: this.config.host,
        port: this.config.port,
        durationMs: Date.now() - startedAt,
      });

      return result;
    } catch (error) {
      if (error instanceof EmailConfigNotSetError) {
        throw error;
      }
      const deliveryError = toEmailDeliveryError(error);
      this.logDeliveryError(input.template, deliveryError, Date.now() - startedAt);
      throw deliveryError;
    }
  }

  async sendOrLog(input: SendEmailInput): Promise<void> {
    if (!this.isConfigured) {
      this.logger.log({
        event: 'email.send.skipped',
        template: input.template,
        reason: 'email_not_configured',
      });
      return;
    }
    try {
      await this.send(input);
    } catch (error) {
      if (!(error instanceof EmailDeliveryError)) {
        const deliveryError = toEmailDeliveryError(error);
        this.logDeliveryError(input.template, deliveryError, 0);
      }
    }
  }
}
