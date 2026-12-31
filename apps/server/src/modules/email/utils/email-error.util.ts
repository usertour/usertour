import { getSystemErrorName } from 'node:util';

import { EmailDeliveryError } from '../errors/email-delivery.error';

type SmtpFailure = NodeJS.ErrnoException & {
  command?: string;
  responseCode?: number;
  library?: string;
  reason?: string;
};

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

const tlsCodes = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_UNSUPPORTED_PROTOCOL',
  'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION',
]);

// Nodemailer can replace a certificate error's code with ESOCKET. Match only
// known transport diagnostics, never forward the original message or reason.
function isTlsConfigurationError(error: SmtpFailure): boolean {
  if (tlsCodes.has(error.code)) return true;
  const message = typeof error.message === 'string' ? error.message : '';
  if (error.code === 'ECONNECTION' && error.command === 'EHLO') {
    return message.startsWith('EHLO failed but HELO does not support required STARTTLS');
  }
  if (error.code !== 'ESOCKET' && error.code !== 'ECONNECTION') return false;
  if (
    /self[- ]signed certificate|certificate (?:has expired|is not yet valid)|unable to (?:verify the first certificate|get (?:local )?issuer certificate)|does not match certificate/i.test(
      message,
    )
  ) {
    return true;
  }
  // An unexpected EOF can occur after DATA even over TLS. An SSL library
  // name by itself doesn't establish that the handshake failed.
  const reason =
    error.library === 'SSL routines' && typeof error.reason === 'string' ? error.reason : '';
  return /wrong version number|unsupported protocol|alert protocol version|no shared cipher|alert handshake failure/i.test(
    `${reason} ${message}`,
  );
}

// Nodemailer overwrites the original system code with ESOCKET or EDNS.
function readCode(error: SmtpFailure): string {
  if (isTlsConfigurationError(error)) return 'ETLS';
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
  const error = (cause ?? {}) as SmtpFailure;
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
