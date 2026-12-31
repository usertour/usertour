import { Logger } from '@nestjs/common';
import { isSingleMailbox, parseEmailConfig } from './email-config';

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

  it.each(['localhost', 'smtp-relay', '127.0.0.1', '::1'])('allows a relay at %s', (host) => {
    const config = parseEmailConfig({ EMAIL_HOST: host, EMAIL_SENDER: 'test@localhost' });
    expect(config.host).toBe(host);
    expect(config.auth).toBeUndefined();
  });

  it.each([
    { EMAIL_USER: 'mailer', EMAIL_PASS: 'private-password' },
    { EMAIL_HOST: 'smtp', EMAIL_USER: 'mailer' },
    { EMAIL_HOST: 'smtp', EMAIL_PASS: 'private-password' },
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
    { EMAIL_HOST: 'smtp', EMAIL_REPLY_TO: 'user@test\r\nBcc: private@host' },
    { EMAIL_HOST: 'smtp', EMAIL_SENDER: '\r' },
  ])('rejects broken active settings before the app starts (#%#)', (env) => {
    expect(() => parseEmailConfig(env)).toThrow('Invalid SMTP configuration');
    expect(Logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'email.config.invalid' }),
      'EmailConfig',
    );
    expect(JSON.stringify((Logger.error as jest.Mock).mock.calls)).not.toContain('private');
  });
});

describe('single sender and reply mailboxes', () => {
  it.each([
    'user@localhost',
    'Mail <no-reply@mail.internal>',
    '"Support, Inc." <team@example.org>',
  ])('accepts %s', (address) => expect(isSingleMailbox(address)).toBe(true));
  it.each([
    '',
    ' ',
    'missing@',
    'Name <>',
    'a@host,b@host',
    'a@host, Name <b@host>',
    'A <a@host>, B <b@host>',
    'a@host\n',
    '\rtest@example.org',
    'a@host\r\nBcc: b@host',
  ])('rejects empty, multiple, and injected addresses (#%#)', (address) =>
    expect(isSingleMailbox(address)).toBe(false),
  );
});
