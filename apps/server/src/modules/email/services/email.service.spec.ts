import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';

import { EmailConfigNotSetError } from '@/modules/common/errors/errors';

import { EmailDeliveryError } from '../errors/email-delivery.error';
import type { SendEmailInput } from '../types/send-email-input.type';
import { parseEmailConfig } from '../utils/email-config.util';
import { EmailService } from './email.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));
jest.mock('@usertour/emails', () => ({ configureEmailBranding: jest.fn() }));

const buildConfigService = (env: NodeJS.ProcessEnv, homepageUrl = 'https://app.example.com') => {
  const email = parseEmailConfig(env);
  return {
    get: (key: string) => {
      if (key === 'email') return email;
      if (key === 'app.homepageUrl') return homepageUrl;
      return undefined;
    },
  } as unknown as ConfigService;
};

const baseEnv: NodeJS.ProcessEnv = {
  EMAIL_HOST: 'smtp.example.com',
  EMAIL_PORT: '465',
  EMAIL_USER: 'mailer',
  EMAIL_PASS: 'secret',
  EMAIL_SENDER: 'Usertour <notifications@notify.usertour.io>',
  EMAIL_REPLY_TO: 'support@usertour.io',
};

const message: SendEmailInput = {
  template: 'verify-email',
  to: 'ada@example.com',
  subject: 'Verify your account',
  html: '<p>Hi</p>',
  text: 'Hi',
};

describe('EmailService', () => {
  const createTransportMock = createTransport as unknown as jest.Mock;
  const sendMail = jest.fn();
  const close = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    createTransportMock.mockReturnValue({ sendMail, close });
    sendMail.mockResolvedValue({ messageId: 'id-1' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('onModuleInit startup validation', () => {
    it('fails fast when SMTP configuration is invalid', () => {
      const service = new EmailService(
        buildConfigService({ EMAIL_HOST: 'smtp.example.com', EMAIL_USER: 'mailer' }),
      );

      expect(() => service.onModuleInit()).toThrow('Invalid email configuration');
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'email.config.invalid',
          problems: expect.arrayContaining([expect.stringContaining('EMAIL_PASS')]),
        }),
      );
    });

    it('boots cleanly when SMTP is disabled', () => {
      const service = new EmailService(buildConfigService({}));

      expect(() => service.onModuleInit()).not.toThrow();
      expect(service.isConfigured).toBe(false);
    });

    it('warns when SMTP is configured without EMAIL_SENDER', () => {
      const service = new EmailService(
        buildConfigService({
          EMAIL_HOST: 'smtp.example.com',
          EMAIL_USER: 'mailer',
          EMAIL_PASS: 'secret',
        }),
      );

      expect(() => service.onModuleInit()).not.toThrow();
      expect(service.isConfigured).toBe(true);
      expect(Logger.prototype.warn).toHaveBeenCalledWith({
        event: 'email.config.warning',
        reason: 'sender_not_configured',
        field: 'EMAIL_SENDER',
      });
    });
  });

  it('opens one pooled transport with explicit timeouts and maxRequeues: 0', async () => {
    const service = new EmailService(buildConfigService(baseEnv));

    await service.send(message);
    await service.send({ ...message, to: 'grace@example.com' });

    expect(createTransportMock).toHaveBeenCalledTimes(1);
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        ignoreTLS: false,
        requireTLS: false,
        auth: { user: 'mailer', pass: 'secret' },
        pool: true,
        maxConnections: 5,
        maxRequeues: 0,
        dnsTimeout: 10_000,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      }),
    );
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('omits auth for unauthenticated SMTP relays', async () => {
    const service = new EmailService(
      buildConfigService({
        EMAIL_HOST: 'relay.internal',
        EMAIL_PORT: '25',
        EMAIL_ENCRYPTION: 'none',
        EMAIL_SENDER: 'noreply@mail.internal',
      }),
    );

    await service.send(message);

    const transportConfig = createTransportMock.mock.calls[0][0];
    expect(transportConfig.auth).toBeUndefined();
    expect(transportConfig).toMatchObject({
      host: 'relay.internal',
      port: 25,
      secure: false,
      ignoreTLS: true,
      requireTLS: false,
    });
  });

  it('sends configured sender and replyTo, and supports per-call overrides', async () => {
    const service = new EmailService(buildConfigService(baseEnv));

    await service.send(message);
    expect(sendMail).toHaveBeenLastCalledWith({
      from: 'Usertour <notifications@notify.usertour.io>',
      replyTo: 'support@usertour.io',
      to: 'ada@example.com',
      subject: 'Verify your account',
      html: '<p>Hi</p>',
      text: 'Hi',
    });

    await service.send({
      ...message,
      from: 'Custom <custom@example.com>',
      replyTo: 'custom-reply@example.com',
    });
    expect(sendMail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: 'Custom <custom@example.com>',
        replyTo: 'custom-reply@example.com',
      }),
    );
  });

  it('omits replyTo when EMAIL_REPLY_TO is not configured', async () => {
    const { EMAIL_REPLY_TO: _omitted, ...envWithoutReplyTo } = baseEnv;
    const service = new EmailService(buildConfigService(envWithoutReplyTo));

    await service.send(message);

    const sentPayload = sendMail.mock.calls[0][0];
    expect('replyTo' in sentPayload).toBe(false);
  });

  it('rejects CR/LF injection in runtime from or replyTo overrides', async () => {
    const service = new EmailService(buildConfigService(baseEnv));

    await expect(
      service.send({ ...message, replyTo: 'ok@example.com\r\nBcc: evil@example.com' }),
    ).rejects.toMatchObject({
      category: 'permanent',
      code: 'INVALID_HEADER',
      retryable: false,
    });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('wraps Nodemailer errors into sanitized EmailDeliveryError and logs structured fields without PII', async () => {
    const service = new EmailService(buildConfigService(baseEnv));
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error('550 5.1.1 <ada@example.com> rejected'), {
        code: 'EENVELOPE',
        command: 'RCPT TO',
        responseCode: 550,
      }),
    );

    await expect(service.send(message)).rejects.toBeInstanceOf(EmailDeliveryError);

    const logged = (Logger.prototype.error as jest.Mock).mock.calls[0][0];
    expect(logged).toMatchObject({
      event: 'email.send.failed',
      template: 'verify-email',
      host: 'smtp.example.com',
      port: 465,
      category: 'permanent',
      code: 'EENVELOPE',
      command: 'RCPT TO',
      responseCode: 550,
      retryable: false,
    });
    expect(JSON.stringify(logged)).not.toContain('ada@example.com');
    expect(JSON.stringify(logged)).not.toContain('Verify your account');
  });

  it('logs email.send.unknown when delivery outcome cannot be determined', async () => {
    const service = new EmailService(buildConfigService(baseEnv));
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error('Timeout'), {
        code: 'ETIMEDOUT',
        command: 'CONN',
      }),
    );

    await expect(service.send(message)).rejects.toMatchObject({
      category: 'unknown',
      code: 'ETIMEDOUT',
      retryable: false,
    });
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email.send.unknown',
        template: 'verify-email',
        retryable: false,
      }),
    );
  });

  it('throws EmailConfigNotSetError on send when disabled, and skips cleanly in sendOrLog', async () => {
    const service = new EmailService(buildConfigService({}));

    await expect(service.send(message)).rejects.toThrow(EmailConfigNotSetError);
    await expect(service.sendOrLog(message)).resolves.toBeUndefined();
    expect(Logger.prototype.log).toHaveBeenCalledWith({
      event: 'email.send.skipped',
      template: 'verify-email',
      reason: 'email_not_configured',
    });
    expect(JSON.stringify((Logger.prototype.log as jest.Mock).mock.calls)).not.toContain(
      'ada@example.com',
    );
  });

  it('sendOrLog swallows transport failure without double-logging', async () => {
    const service = new EmailService(buildConfigService(baseEnv));
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error('421 too many connections'), {
        code: 'ECONNECTION',
        responseCode: 421,
      }),
    );

    await expect(service.sendOrLog(message)).resolves.toBeUndefined();
    expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
  });

  it('has nothing to close on shutdown if no email was ever sent', () => {
    const service = new EmailService(buildConfigService(baseEnv));

    service.onApplicationShutdown();

    expect(close).not.toHaveBeenCalled();
  });

  it('closes the pool on shutdown once one was opened', async () => {
    const service = new EmailService(buildConfigService(baseEnv));
    await service.send(message);

    service.onApplicationShutdown();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('fails a send after shutdown with transient SMTP_TRANSPORT_CLOSED instead of hanging', async () => {
    const service = new EmailService(buildConfigService(baseEnv));
    await service.send(message);

    service.onApplicationShutdown();

    await expect(service.send(message)).rejects.toMatchObject({
      category: 'transient',
      code: 'SMTP_TRANSPORT_CLOSED',
      retryable: true,
    });
    await expect(service.sendOrLog(message)).resolves.toBeUndefined();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
