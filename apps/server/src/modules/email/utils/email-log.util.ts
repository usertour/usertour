import { BaseError } from '@/modules/common/errors/base-error';
import { Prisma } from '@prisma/client';
import { EmailDeliveryError } from '../errors/email-delivery.error';

const errorNames = new Set([
  'TypeError',
  'RangeError',
  'SyntaxError',
  'TimeoutError',
  'ReplyError',
  'MaxRetriesPerRequestError',
  'ClusterAllFailedError',
  'AbortError',
  'PrismaClientUnknownRequestError',
  'PrismaClientValidationError',
  'PrismaClientRustPanicError',
]);
const networkCodes = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ECONNRESET',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

/** Project only safe diagnostics. Messages, stacks, causes and metadata can include credentials. */
export function emailErrorFields(error: unknown) {
  if (error instanceof EmailDeliveryError) {
    return {
      errorName: 'EmailDeliveryError',
      category: error.category,
      code: error.code,
      command: error.command,
      responseCode: error.responseCode,
      retryable: error.retryable,
    };
  }
  if (error instanceof BaseError) {
    return { errorName: error.constructor.name, code: error.code };
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientInitializationError
  ) {
    const code =
      error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error.errorCode;
    return {
      errorName:
        error instanceof Prisma.PrismaClientKnownRequestError
          ? 'PrismaClientKnownRequestError'
          : 'PrismaClientInitializationError',
      code: /^P\d{4}$/.test(code) ? code : undefined,
    };
  }
  if (!(error instanceof Error)) return { errorName: 'UnknownError' };
  const { name, code } = error as NodeJS.ErrnoException;
  return {
    errorName: errorNames.has(name) ? name : 'Error',
    code: networkCodes.has(code) ? code : undefined,
  };
}
