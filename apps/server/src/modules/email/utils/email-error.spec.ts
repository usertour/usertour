import { constants } from 'node:os';
import { EmailDeliveryError, classifyEmailError } from './email-error';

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
    { code: 'ECONNRESET' },
    { message: 'Reached maximum number of retries after connection was closed' },
  ])('does not retry a possible lost final acknowledgement (%j)', (cause) => {
    expect(classifyEmailError({ ...cause, command: 'CONN' })).toMatchObject({
      category: 'unknown',
      retryable: false,
    });
  });

  it('does not copy arbitrary provider fields or retain the original error', () => {
    const cause = Object.assign(new Error('private'), {
      code: 'private',
      command: 'AUTH private',
      responseCode: 'private',
      response: 'private',
    });
    const result = classifyEmailError(cause);
    expect(result).toBeInstanceOf(EmailDeliveryError);
    expect(result.code).toBe('UNKNOWN');
    expect(result.command).toBeUndefined();
    expect(result.responseCode).toBeUndefined();
    expect(result).not.toHaveProperty('cause');
    expect([result.stack, JSON.stringify(result)].join(' ')).not.toContain('private');
  });
});
