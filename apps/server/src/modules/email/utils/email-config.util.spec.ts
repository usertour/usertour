import { EmailConfigNotSetError } from '@/modules/common/errors/errors';

import {
  DEFAULT_EMAIL_ENCRYPTION,
  DEFAULT_EMAIL_PORT,
  DEFAULT_EMAIL_SENDER,
  EMAIL_CONNECTION_TIMEOUT_MS,
  EMAIL_DNS_TIMEOUT_MS,
  EMAIL_GREETING_TIMEOUT_MS,
  EMAIL_SOCKET_TIMEOUT_MS,
  EMAIL_TRANSPORT_MAX_CONNECTIONS,
  EMAIL_TRANSPORT_MAX_REQUEUES,
} from '../constants/email.constant';
import {
  buildEmailTransportOptions,
  isEmailConfigured,
  isValidEmailHost,
  isValidMailboxAddress,
  parseEmailConfig,
} from './email-config.util';

describe('email-config.util', () => {
  describe('isValidMailboxAddress', () => {
    it.each([
      'support@usertour.io',
      'Usertour <support@usertour.io>',
      '"Usertour, Inc." <notifications@notify.usertour.io>',
      'noreply@localhost',
      'e2e-no-send@localhost',
      'noreply@mail.internal',
      'Usertour <noreply@localhost>',
      '  support@usertour.io  ',
    ])('accepts valid mailbox address %p', (address) => {
      expect(isValidMailboxAddress(address)).toBe(true);
    });

    it.each([
      '',
      '   ',
      'invalid-email',
      '<>',
      'Usertour <>',
      'a@b.com, c@d.com',
      'User <a@b.com>, Other <c@d.com>',
      'User <a@b.com> extra',
      'support@usertour.io\n',
      'support@usertour.io\r\nBcc: evil@example.com',
      'Usertour\n <support@usertour.io>',
      'user@.example.com',
      '.user@example.com',
      'user..name@example.com',
      'user@example..com',
    ])('rejects invalid mailbox address %p', (address) => {
      expect(isValidMailboxAddress(address)).toBe(false);
    });
  });

  describe('isValidEmailHost', () => {
    it.each([
      'smtp.resend.com',
      'localhost',
      'mailpit',
      '127.0.0.1',
      '::1',
      'smtp-relay.corp.internal',
    ])('accepts valid host %p', (host) => {
      expect(isValidEmailHost(host)).toBe(true);
    });

    it.each([
      '',
      '   ',
      'smtp://smtp.resend.com',
      'https://smtp.resend.com',
      'smtp.resend.com:465',
      'smtp.resend.com/path',
      'smtp resend.com',
      'smtp.resend.com\n',
    ])('rejects invalid host %p', (host) => {
      expect(isValidEmailHost(host)).toBe(false);
    });
  });

  describe('parseEmailConfig', () => {
    it('returns disabled when host, user, and pass are all empty', () => {
      const config = parseEmailConfig({
        EMAIL_AUTH_ENABLED: 'true',
        EMAIL_PORT: '465',
        EMAIL_ENCRYPTION: 'auto',
        EMAIL_SENDER: 'Usertour <noreply@example.com>',
      });

      expect(config.status).toBe('disabled');
      expect(config.problems).toEqual([]);
      expect(config.warnings).toEqual([]);
      expect(isEmailConfigured(config)).toBe(false);
    });

    it('stays disabled with warnings when SMTP is not requested but port or encryption is invalid', () => {
      const config = parseEmailConfig({
        EMAIL_HOST: '',
        EMAIL_PORT: 'abc',
        EMAIL_ENCRYPTION: 'ssl',
        EMAIL_SENDER: 'bad-sender',
        EMAIL_REPLY_TO: 'bad-reply-to',
      });

      expect(config.status).toBe('disabled');
      expect(config.problems).toEqual([]);
      expect(config.port).toBe(DEFAULT_EMAIL_PORT);
      expect(config.encryption).toBe(DEFAULT_EMAIL_ENCRYPTION);
      expect(config.sender).toBe(DEFAULT_EMAIL_SENDER);
      expect(config.replyTo).toBe('');
      expect(config.warnings).toEqual([
        { reason: 'invalid_port_ignored', field: 'EMAIL_PORT' },
        { reason: 'invalid_encryption_ignored', field: 'EMAIL_ENCRYPTION' },
        { reason: 'invalid_sender_ignored', field: 'EMAIL_SENDER' },
        { reason: 'invalid_reply_to_ignored', field: 'EMAIL_REPLY_TO' },
      ]);
    });

    it('accepts authenticated SMTP and preserves raw EMAIL_PASS whitespace', () => {
      const config = parseEmailConfig({
        EMAIL_HOST: '  smtp.resend.com  ',
        EMAIL_PORT: '587',
        EMAIL_USER: '  resend  ',
        EMAIL_PASS: '  secret-with-spaces  ',
        EMAIL_ENCRYPTION: ' STARTTLS ',
        EMAIL_SENDER: ' User <notifications@notify.usertour.io> ',
        EMAIL_REPLY_TO: ' support@usertour.io ',
      });

      expect(config).toMatchObject({
        host: 'smtp.resend.com',
        port: 587,
        user: 'resend',
        pass: '  secret-with-spaces  ',
        encryption: 'starttls',
        sender: 'User <notifications@notify.usertour.io>',
        replyTo: 'support@usertour.io',
        senderConfigured: true,
        status: 'configured',
        problems: [],
        warnings: [],
      });
      expect(isEmailConfigured(config)).toBe(true);
    });

    it('accepts unauthenticated SMTP relay when host is set without user or pass', () => {
      const config = parseEmailConfig({
        EMAIL_HOST: 'mail-relay.internal',
        EMAIL_PORT: '25',
        EMAIL_ENCRYPTION: 'none',
        EMAIL_SENDER: 'noreply@mail.internal',
      });

      expect(config).toMatchObject({
        host: 'mail-relay.internal',
        port: 25,
        user: '',
        pass: '',
        encryption: 'none',
        sender: 'noreply@mail.internal',
        status: 'configured',
        problems: [],
        warnings: [],
      });
    });

    it('warns when SMTP is configured without an explicit EMAIL_SENDER', () => {
      const config = parseEmailConfig({
        EMAIL_HOST: 'smtp.resend.com',
        EMAIL_USER: 'resend',
        EMAIL_PASS: 're_123',
      });

      expect(config.status).toBe('configured');
      expect(config.sender).toBe(DEFAULT_EMAIL_SENDER);
      expect(config.senderConfigured).toBe(false);
      expect(config.warnings).toEqual([{ reason: 'sender_not_configured', field: 'EMAIL_SENDER' }]);
    });

    it.each([
      ['user without pass', { EMAIL_HOST: 'smtp.example.com', EMAIL_USER: 'mailer' }],
      ['pass without user', { EMAIL_HOST: 'smtp.example.com', EMAIL_PASS: 'secret' }],
      ['credentials without host', { EMAIL_USER: 'mailer', EMAIL_PASS: 'secret' }],
      ['non-numeric port', { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: 'abc' }],
      ['trailing garbage port', { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '587abc' }],
      ['port 0', { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '0' }],
      ['port > 65535', { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '65536' }],
      ['invalid encryption', { EMAIL_HOST: 'smtp.example.com', EMAIL_ENCRYPTION: 'ssl' }],
      ['host with protocol', { EMAIL_HOST: 'smtp://smtp.example.com' }],
      ['host with port', { EMAIL_HOST: 'smtp.example.com:587' }],
      ['invalid sender', { EMAIL_HOST: 'smtp.example.com', EMAIL_SENDER: 'not-an-email' }],
      [
        'sender with trailing newline',
        { EMAIL_HOST: 'smtp.example.com', EMAIL_SENDER: 'a@example.com\n' },
      ],
      ['invalid replyTo', { EMAIL_HOST: 'smtp.example.com', EMAIL_REPLY_TO: 'a@b.com, c@d.com' }],
      [
        'replyTo with CRLF',
        { EMAIL_HOST: 'smtp.example.com', EMAIL_REPLY_TO: 'support@example.com\r\n' },
      ],
    ])('marks config invalid for %s', (_label, env) => {
      const config = parseEmailConfig(env);

      expect(config.status).toBe('invalid');
      expect(config.problems.length).toBeGreaterThan(0);
      expect(isEmailConfigured(config)).toBe(false);
    });
  });

  describe('buildEmailTransportOptions', () => {
    it.each([
      {
        label: 'auto on port 465 uses implicit TLS',
        env: { EMAIL_HOST: 'smtp.resend.com', EMAIL_PORT: '465', EMAIL_ENCRYPTION: 'auto' },
        expected: { secure: true, ignoreTLS: false, requireTLS: false },
      },
      {
        label: 'auto on port 587 allows opportunistic STARTTLS',
        env: { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '587', EMAIL_ENCRYPTION: 'auto' },
        expected: { secure: false, ignoreTLS: false, requireTLS: false },
      },
      {
        label: 'tls forces implicit TLS on non-standard port',
        env: { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '2525', EMAIL_ENCRYPTION: 'tls' },
        expected: { secure: true, ignoreTLS: false, requireTLS: false },
      },
      {
        label: 'starttls enforces requireTLS',
        env: { EMAIL_HOST: 'smtp.example.com', EMAIL_PORT: '587', EMAIL_ENCRYPTION: 'starttls' },
        expected: { secure: false, ignoreTLS: false, requireTLS: true },
      },
      {
        label: 'none disables TLS via ignoreTLS',
        env: { EMAIL_HOST: 'mailpit', EMAIL_PORT: '1025', EMAIL_ENCRYPTION: 'none' },
        expected: { secure: false, ignoreTLS: true, requireTLS: false },
      },
    ])('$label', ({ env, expected }) => {
      const options = buildEmailTransportOptions(parseEmailConfig(env));

      expect(options).toMatchObject({
        ...expected,
        pool: true,
        maxConnections: EMAIL_TRANSPORT_MAX_CONNECTIONS,
        maxRequeues: EMAIL_TRANSPORT_MAX_REQUEUES,
        dnsTimeout: EMAIL_DNS_TIMEOUT_MS,
        connectionTimeout: EMAIL_CONNECTION_TIMEOUT_MS,
        greetingTimeout: EMAIL_GREETING_TIMEOUT_MS,
        socketTimeout: EMAIL_SOCKET_TIMEOUT_MS,
      });
      expect(options.auth).toBeUndefined();
    });

    it('includes auth when both user and pass are configured', () => {
      const options = buildEmailTransportOptions(
        parseEmailConfig({
          EMAIL_HOST: 'smtp.resend.com',
          EMAIL_USER: 'resend',
          EMAIL_PASS: 're_secret',
        }),
      );

      expect(options.auth).toEqual({ user: 'resend', pass: 're_secret' });
    });

    it('throws EmailConfigNotSetError when SMTP is not configured', () => {
      expect(() => buildEmailTransportOptions(parseEmailConfig({}))).toThrow(
        EmailConfigNotSetError,
      );
    });
  });
});
