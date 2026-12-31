import { InvalidVerificationSession } from '@/modules/common/errors/errors';
import { Prisma } from '@prisma/client';
import { emailErrorFields } from './email-log.util';

describe('email failure diagnostics', () => {
  const secret = 'MAIL_TEST_SECRET_8F3A91';

  it('preserves the domain error type and code without the message or details', () => {
    const error = new InvalidVerificationSession(secret);
    error.details = { sessionId: secret };
    error.name = secret;
    expect(emailErrorFields(error)).toStrictEqual({
      errorName: 'InvalidVerificationSession',
      code: 'E0008',
    });
  });

  it('keeps a Prisma diagnostic code without parameters or query contents', () => {
    const error = new Prisma.PrismaClientKnownRequestError(secret, {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: secret },
    });
    expect(emailErrorFields(error)).toStrictEqual({
      errorName: 'PrismaClientKnownRequestError',
      code: 'P2002',
    });
  });

  it('recognizes Redis and connection errors without exposing their message', () => {
    const error = Object.assign(new Error(secret), { name: 'ReplyError', code: 'ECONNRESET' });
    expect(emailErrorFields(error)).toStrictEqual({ errorName: 'ReplyError', code: 'ECONNRESET' });
  });

  it('never copies unknown names, codes or arbitrary thrown values', () => {
    const error = Object.assign(new Error(secret), { name: secret, code: secret, cause: secret });
    expect(JSON.stringify(emailErrorFields(error))).toBe('{"errorName":"Error"}');
    expect(emailErrorFields({ name: secret, code: secret })).toEqual({ errorName: 'UnknownError' });
    expect(emailErrorFields(null)).toEqual({ errorName: 'UnknownError' });
  });
});
