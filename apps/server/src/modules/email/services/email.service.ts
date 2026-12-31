import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configureEmailBranding } from '@usertour/emails';
import { type Transporter, createTransport } from 'nodemailer';
import type { SendEmailInput } from '../types/send-email-input.type';
import { type EmailConfig, isSingleMailbox } from '../utils/email-config';
import { EmailDeliveryError, classifyEmailError } from '../utils/email-error';

@Injectable()
export class EmailService implements OnApplicationShutdown {
  private readonly logger = new Logger(EmailService.name);
  private readonly config: EmailConfig | null;
  private transporter?: Transporter;
  private closed = false;

  constructor(configService: ConfigService) {
    this.config = configService.get<EmailConfig>('email') ?? null;
    const appUrl = (configService.get<string>('app.homepageUrl') ?? '').replace(/\/$/, '');
    configureEmailBranding({
      logoUrl: appUrl ? `${appUrl}/images/email-logo.png` : undefined,
    });
  }

  get isConfigured(): boolean {
    return this.config !== null;
  }

  private getTransporter(config: EmailConfig): Transporter {
    // Sending on an already closed pool can leave the promise pending forever.
    if (this.closed) throw new EmailDeliveryError('transient', 'SMTP_TRANSPORT_CLOSED');
    const { host, port, encryption, auth } = config;
    this.transporter ??= createTransport({
      host,
      port,
      secure: encryption === 'tls' || (encryption === 'auto' && port === 465),
      requireTLS: encryption === 'starttls',
      ignoreTLS: encryption === 'none',
      ...(auth && { auth }),
      pool: true,
      maxConnections: 5,
      // A disconnect after DATA may mean the server already accepted the message.
      maxRequeues: 0,
      dnsTimeout: 10_000,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    return this.transporter;
  }

  onApplicationShutdown(): void {
    this.closed = true;
    this.transporter?.close();
  }

  async send(input: SendEmailInput) {
    const start = Date.now();
    const { template, to, subject, html, text } = input;
    const config = this.config;
    try {
      if (!config) throw new EmailDeliveryError('permanent', 'SMTP_NOT_CONFIGURED');
      const from = input.from ?? config.sender;
      const replyTo = input.replyTo ?? config.replyTo;
      if (!isSingleMailbox(from) || (replyTo !== undefined && !isSingleMailbox(replyTo))) {
        throw new EmailDeliveryError('permanent', 'INVALID_MAILBOX');
      }
      const result = await this.getTransporter(config).sendMail({
        from: from.trim(),
        replyTo: replyTo?.trim(),
        to,
        subject,
        html,
        text,
      });
      this.logger.log({ event: 'email.send.success', template, durationMs: Date.now() - start });
      return result;
    } catch (cause) {
      const error = classifyEmailError(cause);
      this.logger.error({
        event: error.category === 'unknown' ? 'email.send.unknown' : 'email.send.failed',
        template,
        host: config?.host,
        port: config?.port,
        code: error.code,
        command: error.command,
        responseCode: error.responseCode,
        category: error.category,
        retryable: error.retryable,
        durationMs: Date.now() - start,
      });
      throw error;
    }
  }

  /** Best-effort notifications must never interrupt their caller. */
  async sendOrLog(input: SendEmailInput): Promise<void> {
    if (!this.isConfigured) {
      this.logger.log({
        event: 'email.send.skipped',
        template: input.template,
        reason: 'smtp_disabled',
      });
      return;
    }
    try {
      await this.send(input);
    } catch {
      // send() already logged the sanitized failure.
    }
  }
}
