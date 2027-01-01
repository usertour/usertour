import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configureEmailBranding } from '@usertour/emails';
import { createTransport } from 'nodemailer';
import { EmailConfigNotSetError } from '@/modules/common/errors/errors';
import type { SendEmailInput } from '../types/send-email-input.type';
import type { EmailConfig } from '../types/email-config.type';
import { EmailDeliveryError } from '../errors/email-delivery.error';
import { EmailService } from './email.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));
jest.mock('@usertour/emails', () => ({ configureEmailBranding: jest.fn() }));

const config: EmailConfig = {
  host: 'smtp.example.com',
  port: 465,
  encryption: 'auto',
  auth: { user: 'mailer', pass: 'mail-secret-8f3a91-password' },
  sender: 'Example <support@example.org>',
  replyTo: 'help@example.org',
};
const makeService = (email: EmailConfig | null = config) =>
  new EmailService(new ConfigService({ email, app: { homepageUrl: 'https://app.example.com/' } }));

const message: SendEmailInput = {
  template: 'verify-email',
  to: 'mail-secret-8f3a91@example.com',
  subject: 'Hello mail-secret-8f3a91 name',
  html: '<p>mail-secret-8f3a91 link</p>',
  text: 'mail-secret-8f3a91 code',
};

describe('EmailService', () => {
  const createTransportMock = createTransport as unknown as jest.Mock;
  const sendMail = jest.fn();
  const close = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    createTransportMock.mockReturnValue({ sendMail, close });
    sendMail.mockResolvedValue({ messageId: 'id-1' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lazily opens one bounded pool without internal requeues', async () => {
    const service = makeService();
    expect(configureEmailBranding).toHaveBeenCalledWith({
      logoUrl: 'https://app.example.com/images/email-logo.png',
    });
    expect(createTransportMock).not.toHaveBeenCalled();
    await Promise.all([
      service.send(message),
      service.send({ ...message, to: 'grace@example.com' }),
    ]);
    expect(createTransportMock).toHaveBeenCalledTimes(1);
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        host: config.host,
        port: 465,
        auth: config.auth,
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

  it.each([
    ['auto', 465, true, false, false],
    ['auto', 587, false, true, false],
    ['auto', 25, false, true, false],
    ['auto', 2525, false, true, false],
    ['tls', 2525, true, false, false],
    ['starttls', 587, false, true, false],
    ['none', 25, false, false, true],
  ] as const)(
    'uses %s on port %i without AUTH for a relay',
    async (encryption, port, secure, requireTLS, ignoreTLS) => {
      const service = makeService({ ...config, encryption, port, auth: undefined });
      expect(service.isConfigured).toBe(true);
      await service.send(message);
      const [options] = createTransportMock.mock.calls[0];
      expect(options).toMatchObject({ port, secure, requireTLS, ignoreTLS });
      expect(options).not.toHaveProperty('auth');
    },
  );

  it('requires STARTTLS before submitting credentials on port 587 by default', async () => {
    await makeService({ ...config, port: 587 }).send(message);
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: config.auth,
        secure: false,
        requireTLS: true,
        ignoreTLS: false,
      }),
    );
  });

  it('applies per-message overrides without changing defaults or leaking the template label', async () => {
    const service = makeService();
    await service.send({ ...message, from: 'test@localhost', replyTo: 'team@localhost' });
    await service.send(message);
    const { to, subject, html, text } = message;
    expect(sendMail).toHaveBeenNthCalledWith(1, {
      from: 'test@localhost',
      replyTo: 'team@localhost',
      to,
      subject,
      html,
      text,
    });
    expect(sendMail).toHaveBeenNthCalledWith(2, {
      from: config.sender,
      replyTo: config.replyTo,
      to,
      subject,
      html,
      text,
    });
    expect(JSON.stringify((Logger.prototype.log as jest.Mock).mock.calls)).not.toContain(
      'mail-secret-8f3a91',
    );
  });

  it.each([{ from: 'a@host,b@host' }, { replyTo: 'a@host\r\nBcc: mail-secret-8f3a91@host' }])(
    'rejects unsafe overrides before connecting (#%#)',
    async (override) => {
      await expect(makeService().send({ ...message, ...override })).rejects.toMatchObject({
        category: 'permanent',
        code: 'INVALID_MAILBOX',
      });
      expect(createTransportMock).not.toHaveBeenCalled();
    },
  );

  it('disables required sends and quietly skips notifications with no SMTP settings', async () => {
    const service = makeService(null);
    expect(service.isConfigured).toBe(false);
    await expect(service.sendOrLog(message)).resolves.toBeUndefined();
    expect(Logger.prototype.error).not.toHaveBeenCalled();
    await expect(service.send(message)).rejects.toBeInstanceOf(EmailConfigNotSetError);
    expect(Logger.prototype.error).not.toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it('throws only a sanitized error and logs bounded fields for a rejection', async () => {
    const cause = Object.assign(new Error('mail-secret-8f3a91@example.com'), {
      response: '550 mail-secret-8f3a91@example.com',
      responseCode: 550,
      command: 'RCPT TO',
      code: 'EENVELOPE',
    });
    sendMail.mockRejectedValueOnce(cause);
    const failure = await makeService()
      .send(message)
      .catch((error) => error);
    expect(failure).toBeInstanceOf(EmailDeliveryError);
    expect(failure).toMatchObject({ retryable: false, responseCode: 550, code: 'EENVELOPE' });
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email.send.failed',
        template: 'verify-email',
        category: 'permanent',
        code: 'EENVELOPE',
        responseCode: 550,
        host: config.host,
        port: 465,
        command: 'RCPT TO',
        durationMs: expect.any(Number),
      }),
    );
    expect(
      JSON.stringify([
        failure,
        failure.message,
        failure.stack,
        (Logger.prototype.error as jest.Mock).mock.calls,
      ]),
    ).not.toContain('mail-secret-8f3a91');
  });

  it('logs an ambiguous result once and lets best-effort notifications finish', async () => {
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', command: 'CONN' }),
    );
    await expect(makeService().sendOrLog(message)).resolves.toBeUndefined();
    expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email.send.unknown',
        retryable: false,
      }),
    );
  });

  it('has nothing to close if no email was sent', () => {
    makeService().onApplicationShutdown();
    expect(close).not.toHaveBeenCalled();
  });

  it('closes the open pool and marks new work during shutdown as retryable', async () => {
    const service = makeService();
    await service.send(message);
    service.onApplicationShutdown();
    expect(close).toHaveBeenCalledTimes(1);
    await expect(service.send(message)).rejects.toMatchObject({
      code: 'SMTP_TRANSPORT_CLOSED',
      retryable: true,
    });
    await expect(service.sendOrLog(message)).resolves.toBeUndefined();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
