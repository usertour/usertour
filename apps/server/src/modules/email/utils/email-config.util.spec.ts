import { Logger } from '@nestjs/common';
import { parseEmailConfig } from './email-config.util';
import { isSingleMailbox } from './is-single-mailbox.util';

describe('SMTP configuration', () => {
  beforeEach(() => {
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('stays disabled when only sample settings are present', () => {
    expect(parseEmailConfig({})).toBeNull();
    expect(
      parseEmailConfig({
        EMAIL_HOST: ' ',
        EMAIL_USER: '',
        EMAIL_PASS: '',
        EMAIL_PORT: '465',
        EMAIL_ENCRYPTION: 'auto',
        EMAIL_SENDER: 'Example <user@example.org>',
      }),
    ).toBeNull();
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('warns about invalid unused settings without blocking startup', () => {
    expect(parseEmailConfig({ EMAIL_PORT: 'abc' })).toBeNull();
    expect(Logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'email.config.ignored' }),
      'EmailConfig',
    );
  });

  it('defaults to port 465 and preserves the legacy sender with a warning', () => {
    expect(
      parseEmailConfig({ EMAIL_HOST: ' smtp ', EMAIL_PORT: '', EMAIL_ENCRYPTION: '' }),
    ).toEqual({
      host: 'smtp',
      port: 465,
      encryption: 'auto',
      sender: 'Usertour <support@usertour.io>',
    });
    expect(Logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'email.config.default_sender' }),
      'EmailConfig',
    );
  });

  it('normalizes configuration while preserving password whitespace', () => {
    expect(
      parseEmailConfig({
        EMAIL_HOST: ' mail.internal ',
        EMAIL_PORT: ' 587 ',
        EMAIL_ENCRYPTION: ' STARTTLS ',
        EMAIL_USER: ' mailer ',
        EMAIL_PASS: ' secret ',
        EMAIL_SENDER: ' Example <test@localhost> ',
        EMAIL_REPLY_TO: ' team@internal ',
      }),
    ).toEqual({
      host: 'mail.internal',
      port: 587,
      encryption: 'starttls',
      auth: { user: 'mailer', pass: ' secret ' },
      sender: 'Example <test@localhost>',
      replyTo: 'team@internal',
    });
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('keeps legacy sender and reply-to forms that Nodemailer can deliver', () => {
    const config = parseEmailConfig({
      EMAIL_HOST: 'mail',
      EMAIL_SENDER: '<team@example.org>',
      EMAIL_REPLY_TO: 'team@example.org (Example)',
    });
    expect(config.sender).toBe('<team@example.org>');
    expect(config.replyTo).toBe('team@example.org (Example)');
  });

  it.each(['\r', '\n', '\r\n'])(
    'rejects line breaks before trimming SMTP credentials (%j)',
    (lineBreak) => {
      for (const key of ['EMAIL_USER', 'EMAIL_PASS']) {
        const env = {
          EMAIL_HOST: 'mail',
          EMAIL_USER: 'user',
          EMAIL_PASS: 'password',
          [key]: `smtp-test-8f3a91${lineBreak}`,
        };
        expect(() => parseEmailConfig(env)).toThrow(key);
      }
      expect(() => parseEmailConfig({ EMAIL_USER: lineBreak })).toThrow('EMAIL_USER');
      expect(JSON.stringify((Logger.error as jest.Mock).mock.calls)).not.toContain(
        'smtp-test-8f3a91',
      );
    },
  );

  it('reports all invalid settings together without their values', () => {
    const secret = 'smtp-test-8f3a91';
    const env = {
      EMAIL_HOST: 'smtp://bad',
      EMAIL_PORT: '0',
      EMAIL_ENCRYPTION: secret,
      EMAIL_USER: `${secret}\n`,
      EMAIL_PASS: `${secret}\r`,
      EMAIL_SENDER: secret,
      EMAIL_REPLY_TO: secret,
    };
    let reason = '';
    try {
      parseEmailConfig(env);
    } catch (error) {
      reason = (error as Error).message;
    }
    expect(Logger.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify((Logger.error as jest.Mock).mock.calls);
    for (const key of Object.keys(env)) {
      expect(logged).toContain(key);
      expect(reason).toContain(key);
    }
    expect(reason + logged).not.toContain(secret);
  });

  it.each(['localhost', 'smtp-relay', '127.0.0.1', '::1'])('allows a relay at %s', (host) => {
    const config = parseEmailConfig({ EMAIL_HOST: host, EMAIL_SENDER: 'test@localhost' });
    expect(config.host).toBe(host);
    expect(config.auth).toBeUndefined();
  });

  it.each([
    { EMAIL_USER: 'mailer', EMAIL_PASS: 'smtp-test-8f3a91-password' },
    { EMAIL_HOST: 'smtp', EMAIL_USER: 'mailer' },
    { EMAIL_HOST: 'smtp', EMAIL_PASS: 'smtp-test-8f3a91-password' },
    { EMAIL_HOST: 'smtp://smtp.example.org' },
    { EMAIL_HOST: 'smtp.example.org:465' },
    { EMAIL_HOST: 'bad host' },
    { EMAIL_HOST: 'smtp\n' },
    { EMAIL_HOST: 'smtp', EMAIL_ENCRYPTION: 'unsafe' },
    ...['0', '-1', '65536', '587x', '5e2', 'abc', '5.0'].map((EMAIL_PORT) => ({
      EMAIL_HOST: 'smtp',
      EMAIL_PORT,
    })),
    { EMAIL_HOST: 'smtp', EMAIL_SENDER: 'bad' },
    { EMAIL_HOST: 'smtp', EMAIL_SENDER: 'Example (Billing <mail@example.org>' },
    { EMAIL_HOST: 'smtp', EMAIL_REPLY_TO: 'Example (Billing <mail@example.org>' },
    { EMAIL_HOST: 'smtp', EMAIL_REPLY_TO: 'user@test\r\nBcc: smtp-test-8f3a91@host' },
    { EMAIL_HOST: 'smtp', EMAIL_SENDER: '\r' },
  ])('rejects broken active settings before the app starts (#%#)', (env) => {
    expect(() => parseEmailConfig(env)).toThrow('Invalid SMTP configuration');
    expect(Logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'email.config.invalid' }),
      'EmailConfig',
    );
    expect(JSON.stringify((Logger.error as jest.Mock).mock.calls)).not.toContain(
      'smtp-test-8f3a91',
    );
  });
});

describe('single sender and reply mailboxes', () => {
  it.each([
    'user@localhost',
    'Mail <no-reply@mail.internal>',
    '"Support, Inc." <team@example.org>',
    '<team@example.org>',
    'team@example.org (Example)',
    'Example (Billing) <mail@example.org>',
    '"Support \\"UK\\"" <team@example.org>',
  ])('accepts %s', (address) => expect(isSingleMailbox(address)).toBe(true));
  it.each([
    '',
    ' ',
    'missing@',
    'Name <>',
    'a@host,b@host',
    'a@host, Name <b@host>',
    'A <a@host>, B <b@host>',
    'a@example.org <b@example.org>',
    'Team <team@example.org> <other@example.org>',
    'Team: <team@example.org>;',
    'Team <team@example.org',
    'team@example.org (Example',
    'Team\u0000 <team@example.org>',
    'Example (Billing <mail@example.org>',
    'a@host\n',
    '\rtest@example.org',
    'a@host\r\nBcc: b@host',
  ])('rejects empty, multiple, and injected addresses (#%#)', (address) =>
    expect(isSingleMailbox(address)).toBe(false),
  );
});
