import { getSystemErrorName } from 'node:util';

type DeliveryCategory = 'transient' | 'permanent' | 'unknown';

const networkCodes = ['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'];
const permanentCodes = ['EAUTH', 'EENVELOPE', 'ETLS', 'EMESSAGE', 'ENOTFOUND'];
const knownCodes = new Set([
  ...networkCodes,
  ...permanentCodes,
  'EDNS',
  'ETIMEDOUT',
  'ESOCKET',
  'ECONNECTION',
  'EPIPE',
  'ECONNRESET',
  'ESTREAM',
  'EPROTOCOL',
]);
const commands = new Set([
  'CONN',
  'API',
  'HELO',
  'EHLO',
  'STARTTLS',
  'AUTH',
  'AUTH LOGIN',
  'AUTH PLAIN',
  'AUTH CRAM-MD5',
  'AUTH XOAUTH2',
  'MAIL FROM',
  'RCPT TO',
  'DATA',
  'RSET',
  'QUIT',
]);

/** Only allowlisted diagnostics can leave the transport, including through error stacks. */
export class EmailDeliveryError extends Error {
  constructor(
    readonly category: DeliveryCategory,
    readonly code: string,
    readonly command?: string,
    readonly responseCode?: number,
  ) {
    super(`Email delivery ${category}: ${code}`);
    this.name = 'EmailDeliveryError';
  }

  get retryable(): boolean {
    return this.category === 'transient';
  }
}

// Nodemailer overwrites the original system code with ESOCKET or EDNS.
function readCode(error: NodeJS.ErrnoException): string {
  if (
    (error.code === 'ESOCKET' || error.code === 'EDNS') &&
    Number.isSafeInteger(error.errno) &&
    error.errno < 0
  ) {
    const systemCode = getSystemErrorName(error.errno);
    if (knownCodes.has(systemCode)) return systemCode;
  }
  if (
    error.code === 'EDNS' &&
    typeof error.message === 'string' &&
    /\bENOTFOUND\b/.test(error.message)
  ) {
    return 'ENOTFOUND';
  }
  return knownCodes.has(error.code) ? error.code : 'UNKNOWN';
}

export function classifyEmailError(cause: unknown): EmailDeliveryError {
  if (cause instanceof EmailDeliveryError) return cause;
  const error = (cause ?? {}) as NodeJS.ErrnoException & {
    command?: string;
    responseCode?: number;
  };
  const code = readCode(error);
  const command = commands.has(error.command) ? error.command : undefined;
  const status = error.responseCode;
  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    return new EmailDeliveryError(status < 500 ? 'transient' : 'permanent', code, command, status);
  }

  if (error.message === 'Connection pool was closed') {
    return new EmailDeliveryError('transient', 'SMTP_TRANSPORT_CLOSED');
  }
  if (permanentCodes.includes(code)) return new EmailDeliveryError('permanent', code, command);

  // A socket timeout or reset can also be reported as CONN while waiting for
  // the final DATA acknowledgement. Only retry a known pre-submission failure.
  if (
    networkCodes.includes(code) ||
    code === 'EDNS' ||
    (code === 'ETIMEDOUT' &&
      (error.syscall === 'connect' ||
        error.message === 'Connection timeout' ||
        error.message === 'Greeting never received'))
  ) {
    return new EmailDeliveryError('transient', code, command);
  }
  return new EmailDeliveryError('unknown', code, command);
}
