import { EmailDeliveryError } from '../errors/email-delivery.error';
import { classifyEmailError, toEmailDeliveryError } from './email-error.util';

describe('email-error.util', () => {
  describe('classifyEmailError — simulated Nodemailer SMTP failure matrix', () => {
    it('classifies TCP connection refused (ESOCKET + syscall connect) as transient', () => {
      const error = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:2525'), {
        code: 'ESOCKET',
        command: 'CONN',
        syscall: 'connect',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'ESOCKET',
        command: 'CONN',
        retryable: true,
      });
    });

    it('classifies SMTP greeting timeout as transient', () => {
      const error = Object.assign(new Error('Greeting never received'), {
        code: 'ETIMEDOUT',
        command: 'CONN',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'ETIMEDOUT',
        command: 'CONN',
        retryable: true,
      });
    });

    it('classifies connection timeout as transient', () => {
      const error = Object.assign(new Error('Connection timeout'), {
        code: 'ETIMEDOUT',
        command: 'CONN',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'ETIMEDOUT',
        command: 'CONN',
        retryable: true,
      });
    });

    it('classifies disconnect after DATA submission as unknown (non-retryable)', () => {
      const error = Object.assign(new Error('Connection closed unexpectedly'), {
        code: 'ECONNECTION',
        command: 'CONN',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'unknown',
        code: 'ECONNECTION',
        command: 'CONN',
        retryable: false,
      });
    });

    it('classifies ambiguous socket timeout waiting for response as unknown (non-retryable)', () => {
      const error = Object.assign(new Error('Timeout'), {
        code: 'ETIMEDOUT',
        command: 'CONN',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'unknown',
        code: 'ETIMEDOUT',
        command: 'CONN',
        retryable: false,
      });
    });

    it('classifies 451 after DATA as transient', () => {
      const error = Object.assign(new Error('Message failed: 451 Try again later'), {
        code: 'EMESSAGE',
        command: 'DATA',
        responseCode: 451,
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'EMESSAGE',
        command: 'DATA',
        responseCode: 451,
        retryable: true,
      });
    });

    it('classifies 550 after DATA as permanent', () => {
      const error = Object.assign(new Error('Message failed: 550 Mailbox unavailable'), {
        code: 'EMESSAGE',
        command: 'DATA',
        responseCode: 550,
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'permanent',
        code: 'EMESSAGE',
        command: 'DATA',
        responseCode: 550,
        retryable: false,
      });
    });
  });

  describe('additional error categories', () => {
    it('classifies queued pool close error as transient', () => {
      expect(classifyEmailError(new Error('Connection pool was closed'))).toEqual({
        category: 'transient',
        code: 'SMTP_TRANSPORT_CLOSED',
        retryable: true,
      });
    });

    it('classifies DNS lookup failures as transient', () => {
      const error = Object.assign(new Error('getaddrinfo EAI_AGAIN smtp.example.com'), {
        code: 'EDNS',
        command: 'CONN',
        syscall: 'getaddrinfo',
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'EDNS',
        command: 'CONN',
        retryable: true,
      });
    });

    it('classifies SMTP 421 and 450 responses as transient', () => {
      const e421 = Object.assign(new Error('421 Service not available'), {
        code: 'ECONNECTION',
        command: 'EHLO',
        responseCode: 421,
      });
      const e450 = Object.assign(new Error('450 Greylisted'), {
        code: 'EENVELOPE',
        command: 'RCPT TO',
        responseCode: 450,
      });

      expect(classifyEmailError(e421).category).toBe('transient');
      expect(classifyEmailError(e421).retryable).toBe(true);
      expect(classifyEmailError(e450).category).toBe('transient');
      expect(classifyEmailError(e450).retryable).toBe(true);
    });

    it('classifies authentication failures as permanent and normalizes AUTH command', () => {
      const error = Object.assign(new Error('Invalid login: 535 Authentication failed'), {
        code: 'EAUTH',
        command: 'AUTH PLAIN',
        responseCode: 535,
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'permanent',
        code: 'EAUTH',
        command: 'AUTH',
        responseCode: 535,
        retryable: false,
      });
    });

    it('classifies temporary 454 AUTH response as transient', () => {
      const error = Object.assign(new Error('454 Temporary authentication failure'), {
        code: 'EAUTH',
        command: 'AUTH LOGIN',
        responseCode: 454,
      });

      expect(classifyEmailError(error)).toEqual({
        category: 'transient',
        code: 'EAUTH',
        command: 'AUTH',
        responseCode: 454,
        retryable: true,
      });
    });

    it.each([
      {
        label: 'ETLS upgrade error',
        error: Object.assign(new Error('Error upgrading connection with STARTTLS'), {
          code: 'ETLS',
          command: 'STARTTLS',
        }),
        expectedCode: 'ETLS',
      },
      {
        label: 'self-signed certificate error',
        error: Object.assign(new Error('self-signed certificate'), {
          code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
          command: 'CONN',
        }),
        expectedCode: 'DEPTH_ZERO_SELF_SIGNED_CERT',
      },
      {
        label: 'wrong TLS version wrapped as ESOCKET',
        error: Object.assign(
          new Error('SSL routines:tls_validate_record_header:wrong version number'),
          {
            code: 'ESOCKET',
            command: 'CONN',
            library: 'SSL routines',
          },
        ),
        expectedCode: 'ETLS',
      },
      {
        label: 'missing required STARTTLS on EHLO',
        error: Object.assign(new Error('EHLO failed but HELO does not support required STARTTLS'), {
          code: 'ECONNECTION',
          command: 'EHLO',
        }),
        expectedCode: 'ETLS',
      },
    ])('classifies $label as permanent', ({ error, expectedCode }) => {
      const classified = classifyEmailError(error);
      expect(classified.category).toBe('permanent');
      expect(classified.code).toBe(expectedCode);
      expect(classified.retryable).toBe(false);
    });

    it('returns existing EmailDeliveryError unchanged', () => {
      const existing = new EmailDeliveryError({
        category: 'transient',
        code: 'SMTP_TRANSPORT_CLOSED',
        retryable: true,
      });

      expect(toEmailDeliveryError(existing)).toBe(existing);
    });

    it('never leaks raw SMTP response, recipient email, or secrets in EmailDeliveryError', () => {
      const raw = Object.assign(
        new Error(
          'Recipient command failed: 550 5.1.1 <secret-user@example.com> token=re_live_123',
        ),
        {
          code: 'EENVELOPE',
          command: 'RCPT TO <secret-user@example.com>',
          responseCode: 550,
          response: '550 5.1.1 <secret-user@example.com>: User unknown',
        },
      );

      const wrapped = toEmailDeliveryError(raw);

      expect(wrapped).toBeInstanceOf(EmailDeliveryError);
      expect(wrapped.message).toBe('Email delivery failed (permanent:EENVELOPE/550)');
      expect(wrapped.message).not.toContain('secret-user@example.com');
      expect(wrapped.message).not.toContain('re_live_123');
      expect(wrapped.command).toBeUndefined();
      expect((wrapped as unknown as { cause?: unknown }).cause).toBeUndefined();
    });
  });
});
