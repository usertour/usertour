import { constants } from 'node:os';
import { EmailDeliveryError } from '../errors/email-delivery.error';
import { classifyEmailError } from './email-error.util';

describe('SMTP failure classification', () => {
  it.each([
    { code: 'EDNS' },
    { code: 'EAI_AGAIN' },
    { code: 'ECONNREFUSED' },
    { code: 'EHOSTUNREACH' },
    { code: 'ENETUNREACH' },
    { code: 'ETIMEDOUT', message: 'Connection timeout' },
    { code: 'ETIMEDOUT', message: 'Greeting never received' },
    { message: 'Connection pool was closed' },
    ...[421, 450, 451, 452].map((responseCode) => ({
      code: 'EMESSAGE',
      command: 'DATA',
      responseCode,
    })),
  ])('retries known temporary failures (%j)', (cause) => {
    expect(classifyEmailError(cause)).toMatchObject({ category: 'transient', retryable: true });
  });

  it.each([
    { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    { code: 'ERR_SSL_WRONG_VERSION_NUMBER' },
    { code: 'ERR_TLS_CERT_ALTNAME_INVALID' },
    { code: 'CERT_HAS_EXPIRED' },
    { code: 'ESOCKET', message: 'self-signed certificate' },
    { code: 'ESOCKET', message: 'unable to verify the first certificate' },
    { code: 'ESOCKET', message: "Hostname/IP does not match certificate's altnames: mail.test" },
    { code: 'ESOCKET', message: 'SSL routines:wrong version number:openssl' },
    { code: 'ESOCKET', library: 'SSL routines', reason: 'unsupported protocol' },
    {
      code: 'ECONNECTION',
      command: 'EHLO',
      message: 'EHLO failed but HELO does not support required STARTTLS. response=500',
    },
  ])('recognizes a TLS configuration failure (%j)', (cause) => {
    expect(classifyEmailError(cause)).toMatchObject({
      code: 'ETLS',
      category: 'permanent',
      retryable: false,
    });
  });

  it.each([
    [454, 'transient', true],
    [502, 'permanent', false],
  ] as const)('honors SMTP %i during STARTTLS', (responseCode, category, retryable) => {
    expect(classifyEmailError({ code: 'ETLS', command: 'STARTTLS', responseCode })).toMatchObject({
      code: 'ETLS',
      responseCode,
      category,
      retryable,
    });
  });

  it('recovers the system error under a Nodemailer socket error', () => {
    expect(
      classifyEmailError({
        code: 'ESOCKET',
        errno: -constants.errno.ECONNREFUSED,
        syscall: 'connect',
      }),
    ).toMatchObject({ category: 'transient', code: 'ECONNREFUSED' });
  });

  it.each([
    { code: 'EAUTH', responseCode: 535 },
    { code: 'ETLS' },
    { code: 'EDNS', message: 'getaddrinfo ENOTFOUND smtp.invalid' },
    { code: 'EENVELOPE', responseCode: 550 },
    { code: 'EMESSAGE', command: 'DATA', responseCode: 554 },
  ])('stops on a permanent failure (%j)', (cause) => {
    expect(classifyEmailError(cause)).toMatchObject({ category: 'permanent', retryable: false });
  });

  it.each([
    { code: 'ETIMEDOUT', message: 'Timeout' },
    { code: 'ECONNECTION', message: 'Connection closed unexpectedly' },
    { code: 'ESOCKET', errno: -constants.errno.ECONNRESET },
    { code: 'EPIPE' },
    { code: 'ESOCKET', library: 'SSL routines', reason: 'unexpected eof while reading' },
    { code: 'ECONNRESET' },
    { message: 'Reached maximum number of retries after connection was closed' },
  ])('does not retry a possible lost final acknowledgement (%j)', (cause) => {
    expect(classifyEmailError({ ...cause, command: 'CONN' })).toMatchObject({
      category: 'unknown',
      retryable: false,
    });
  });

  it('does not copy arbitrary provider fields or retain the original error', () => {
    const cause = Object.assign(new Error('MAIL_TEST_SECRET_8F3A91'), {
      code: 'MAIL_TEST_SECRET_8F3A91',
      command: 'AUTH MAIL_TEST_SECRET_8F3A91',
      responseCode: 'MAIL_TEST_SECRET_8F3A91',
      response: 'MAIL_TEST_SECRET_8F3A91',
    });
    const result = classifyEmailError(cause);
    expect(result).toBeInstanceOf(EmailDeliveryError);
    expect(result.code).toBe('UNKNOWN');
    expect(result.command).toBeUndefined();
    expect(result.responseCode).toBeUndefined();
    expect(result).not.toHaveProperty('cause');
    expect([result.message, result.stack, JSON.stringify(result)].join(' ')).not.toContain(
      'MAIL_TEST_SECRET_8F3A91',
    );
  });
});
