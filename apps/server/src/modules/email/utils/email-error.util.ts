import { EmailDeliveryError } from '../errors/email-delivery.error';
import type { EmailDeliveryErrorDetails } from '../types/email-error.type';

const ALLOWED_COMMANDS = new Set([
  'CONN',
  'EHLO',
  'HELO',
  'STARTTLS',
  'AUTH',
  'MAIL FROM',
  'RCPT TO',
  'DATA',
  'RSET',
  'QUIT',
  'API',
]);

const TLS_CERT_ERROR_CODES = new Set([
  'ETLS',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'HOSTNAME_MISMATCH',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
]);

const PERMANENT_CLIENT_ERROR_CODES = new Set(['EENVELOPE', 'EMESSAGE', 'ESTREAM', 'EPROTOCOL']);

const DNS_ERROR_CODES = new Set([
  'EDNS',
  'EAI_AGAIN',
  'EAI_NODATA',
  'EAI_NONAME',
  'ENOTFOUND',
  'ESERVFAIL',
  'EREFUSED',
]);

const CONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
]);

const TLS_MESSAGE_PATTERN =
  /wrong version number|self[- ]signed certificate|unable to verify|certificate has expired|certificate is not yet valid|hostname\/ip does not match|does not support required starttls|ssl routines|error initiating tls|error upgrading connection with starttls/i;

const PRE_SUBMIT_TIMEOUT_PATTERN = /^(?:connection timeout|greeting never received)\b/i;

const CONNECT_MESSAGE_PATTERN = /\b(?:ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EHOSTDOWN)\b/;

const SAFE_CODE_PATTERN = /^[A-Z0-9_]+$/;

interface NodemailerLikeError {
  code?: unknown;
  command?: unknown;
  responseCode?: unknown;
  syscall?: unknown;
  library?: unknown;
  message?: unknown;
}

const sanitizeCode = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim().toUpperCase();
  return SAFE_CODE_PATTERN.test(normalized) ? normalized : undefined;
};

const sanitizeCommand = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim().toUpperCase();
  if (normalized.startsWith('AUTH ')) {
    return 'AUTH';
  }
  return ALLOWED_COMMANDS.has(normalized) ? normalized : undefined;
};

const sanitizeResponseCode = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) {
    return value;
  }
  return undefined;
};

/**
 * Classifies a Nodemailer / network error into an allowlisted delivery outcome:
 * - `transient`: confirmed pre-submission or explicit SMTP 4xx; safe to retry.
 * - `permanent`: auth, TLS/certificate, config/envelope, or SMTP 5xx; never retry.
 * - `unknown`: ambiguous mid-session timeout or disconnect where delivery status
 *   cannot be verified; never auto-retry to avoid duplicate emails.
 *
 * Raw error messages are inspected strictly for classification and are never
 * copied into the returned object.
 */
export const classifyEmailError = (error: unknown): EmailDeliveryErrorDetails => {
  if (error instanceof EmailDeliveryError) {
    return error.details;
  }

  const err = (error && typeof error === 'object' ? error : {}) as NodemailerLikeError;
  const code = sanitizeCode(err.code);
  const command = sanitizeCommand(err.command);
  const responseCode = sanitizeResponseCode(err.responseCode);
  const syscall = typeof err.syscall === 'string' ? err.syscall.toLowerCase() : '';
  const library = typeof err.library === 'string' ? err.library : '';
  const message = typeof err.message === 'string' ? err.message : '';

  const base = {
    ...(command !== undefined ? { command } : {}),
    ...(responseCode !== undefined ? { responseCode } : {}),
  };

  // Queued entry evicted when SMTPPool.close() ran before assignment to a socket.
  if (message === 'Connection pool was closed') {
    return {
      category: 'transient',
      code: 'SMTP_TRANSPORT_CLOSED',
      retryable: true,
    };
  }

  // Explicit SMTP reply code from the server makes the outcome unambiguous.
  if (responseCode !== undefined) {
    if (responseCode >= 400 && responseCode < 500) {
      return {
        ...base,
        category: 'transient',
        code: code ?? 'ESMTP_4XX',
        retryable: true,
      };
    }
    if (responseCode >= 500 && responseCode < 600) {
      return {
        ...base,
        category: 'permanent',
        code: code ?? 'ESMTP_5XX',
        retryable: false,
      };
    }
  }

  if (code === 'EAUTH') {
    return {
      ...base,
      category: 'permanent',
      code: 'EAUTH',
      retryable: false,
    };
  }

  const isTlsError =
    (code !== undefined &&
      (TLS_CERT_ERROR_CODES.has(code) ||
        code.startsWith('ERR_TLS_') ||
        code.startsWith('ERR_SSL_'))) ||
    library === 'SSL routines' ||
    ((code === 'ESOCKET' || code === 'ECONNECTION') && TLS_MESSAGE_PATTERN.test(message));

  if (isTlsError) {
    return {
      ...base,
      category: 'permanent',
      code: code === 'ESOCKET' || code === 'ECONNECTION' || !code ? 'ETLS' : code,
      retryable: false,
    };
  }

  if (code !== undefined && PERMANENT_CLIENT_ERROR_CODES.has(code)) {
    return {
      ...base,
      category: 'permanent',
      code,
      retryable: false,
    };
  }

  if (syscall === 'getaddrinfo' || (code !== undefined && DNS_ERROR_CODES.has(code))) {
    return {
      ...base,
      category: 'transient',
      code: code ?? 'EDNS',
      retryable: true,
    };
  }

  if (code === 'ETIMEDOUT' && (PRE_SUBMIT_TIMEOUT_PATTERN.test(message) || syscall === 'connect')) {
    return {
      ...base,
      category: 'transient',
      code: 'ETIMEDOUT',
      retryable: true,
    };
  }

  if (
    syscall === 'connect' ||
    (code !== undefined && CONNECT_ERROR_CODES.has(code)) ||
    (code === 'ESOCKET' && CONNECT_MESSAGE_PATTERN.test(message))
  ) {
    return {
      ...base,
      category: 'transient',
      code: code ?? 'ECONNECTION',
      retryable: true,
    };
  }

  return {
    ...base,
    category: 'unknown',
    code: code ?? 'UNKNOWN',
    retryable: false,
  };
};

export const toEmailDeliveryError = (error: unknown): EmailDeliveryError =>
  error instanceof EmailDeliveryError ? error : new EmailDeliveryError(classifyEmailError(error));
