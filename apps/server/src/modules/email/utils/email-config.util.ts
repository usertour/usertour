import { EmailConfigNotSetError } from '@/modules/common/errors/errors';

import {
  DEFAULT_EMAIL_ENCRYPTION,
  DEFAULT_EMAIL_PORT,
  DEFAULT_EMAIL_SENDER,
  EMAIL_CONNECTION_TIMEOUT_MS,
  EMAIL_DNS_TIMEOUT_MS,
  EMAIL_ENCRYPTION_MODES,
  EMAIL_GREETING_TIMEOUT_MS,
  EMAIL_SOCKET_TIMEOUT_MS,
  EMAIL_TRANSPORT_MAX_CONNECTIONS,
  EMAIL_TRANSPORT_MAX_REQUEUES,
  EMAIL_TRANSPORT_POOL,
} from '../constants/email.constant';
import type {
  EmailConfig,
  EmailConfigWarning,
  EmailEncryptionMode,
  EmailTransportOptions,
} from '../types/email-config.type';

const CRLF_PATTERN = /[\r\n]/;
const SCHEME_PREFIX_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
const HOST_PORT_PATTERN = /^[^:]+:\d+$/;
const LOCAL_PART_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const QUOTED_DISPLAY_NAME_PATTERN = /^"(?:[^"\\]|\\.)*"$/;

export const hasCrLf = (value: string): boolean => CRLF_PATTERN.test(value);

/**
 * Validates an SMTP host value: accepts public domains, single-label internal
 * hostnames / Docker service names, IPv4, and IPv6 literals, while rejecting
 * protocol prefixes, ports, whitespace, path separators, and CR/LF.
 */
export const isValidEmailHost = (raw: string): boolean => {
  if (hasCrLf(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if (SCHEME_PREFIX_PATTERN.test(trimmed)) {
    return false;
  }
  if (/[\s/?#@]/.test(trimmed)) {
    return false;
  }
  if (HOST_PORT_PATTERN.test(trimmed)) {
    return false;
  }
  return true;
};

const isValidAddrSpec = (addr: string): boolean => {
  if (!addr || hasCrLf(addr) || /[\s,;<>]/.test(addr)) {
    return false;
  }
  const atIndex = addr.indexOf('@');
  if (atIndex <= 0 || atIndex !== addr.lastIndexOf('@')) {
    return false;
  }
  const local = addr.slice(0, atIndex);
  const domain = addr.slice(atIndex + 1);
  if (
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !LOCAL_PART_PATTERN.test(local)
  ) {
    return false;
  }
  if (domain.length === 0 || domain.length > 253) {
    return false;
  }
  const labels = domain.split('.');
  return labels.every(
    (label) => label.length >= 1 && label.length <= 63 && DOMAIN_LABEL_PATTERN.test(label),
  );
};

/**
 * Validates a single mailbox address (`local@host` or `Display Name <local@host>`).
 * Allows single-label internal hostnames (e.g. `@localhost`, `@mailserver`) so
 * self-hosted internal relays and test environments work without weakening CR/LF
 * or multi-address injection checks. CR/LF is checked on the raw string before
 * trimming so trailing newlines cannot slip past.
 */
export const isValidMailboxAddress = (raw: string): boolean => {
  if (hasCrLf(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.includes('<') || trimmed.includes('>')) {
    const match = /^(.*)<([^<>]+)>$/.exec(trimmed);
    if (!match) {
      return false;
    }
    const displayPart = match[1].trim();
    const addrSpec = match[2];
    if (addrSpec !== addrSpec.trim()) {
      return false;
    }
    if (displayPart) {
      const validDisplay =
        QUOTED_DISPLAY_NAME_PATTERN.test(displayPart) || !/[<>,;"]/.test(displayPart);
      if (!validDisplay) {
        return false;
      }
    }
    return isValidAddrSpec(addrSpec);
  }
  return isValidAddrSpec(trimmed);
};

const parsePort = (
  raw: string | undefined,
): { provided: boolean; valid: boolean; value: number } => {
  if (raw === undefined) {
    return { provided: false, valid: true, value: DEFAULT_EMAIL_PORT };
  }
  if (hasCrLf(raw)) {
    return { provided: true, valid: false, value: DEFAULT_EMAIL_PORT };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { provided: false, valid: true, value: DEFAULT_EMAIL_PORT };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { provided: true, valid: false, value: DEFAULT_EMAIL_PORT };
  }
  const port = Number(trimmed);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    return { provided: true, valid: false, value: DEFAULT_EMAIL_PORT };
  }
  return { provided: true, valid: true, value: port };
};

const parseEncryption = (
  raw: string | undefined,
): { provided: boolean; valid: boolean; value: EmailEncryptionMode } => {
  if (raw === undefined) {
    return { provided: false, valid: true, value: DEFAULT_EMAIL_ENCRYPTION };
  }
  if (hasCrLf(raw)) {
    return { provided: true, valid: false, value: DEFAULT_EMAIL_ENCRYPTION };
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { provided: false, valid: true, value: DEFAULT_EMAIL_ENCRYPTION };
  }
  if ((EMAIL_ENCRYPTION_MODES as readonly string[]).includes(normalized)) {
    return { provided: true, valid: true, value: normalized as EmailEncryptionMode };
  }
  return { provided: true, valid: false, value: DEFAULT_EMAIL_ENCRYPTION };
};

const parseOptionalMailbox = (
  raw: string | undefined,
): { provided: boolean; valid: boolean; value: string } => {
  if (raw === undefined) {
    return { provided: false, valid: true, value: '' };
  }
  if (hasCrLf(raw)) {
    return { provided: true, valid: false, value: '' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { provided: false, valid: true, value: '' };
  }
  if (!isValidMailboxAddress(raw)) {
    return { provided: true, valid: false, value: '' };
  }
  return { provided: true, valid: true, value: trimmed };
};

/**
 * Parses and statically validates SMTP environment variables into a single
 * authoritative `EmailConfig`.
 *
 * Only `EMAIL_HOST`, `EMAIL_USER`, or `EMAIL_PASS` signal intent to enable SMTP:
 * default port / encryption / sender values or `EMAIL_AUTH_ENABLED` alone keep
 * SMTP `disabled` so self-hosted instances without email start cleanly.
 */
export const parseEmailConfig = (env: NodeJS.ProcessEnv): EmailConfig => {
  const rawHost = env.EMAIL_HOST;
  const rawUser = env.EMAIL_USER;
  const rawPass = env.EMAIL_PASS;

  const hostHasCrLf = typeof rawHost === 'string' && hasCrLf(rawHost);
  const userHasCrLf = typeof rawUser === 'string' && hasCrLf(rawUser);
  const passHasCrLf = typeof rawPass === 'string' && hasCrLf(rawPass);

  const host = rawHost?.trim() ?? '';
  const user = rawUser?.trim() ?? '';
  // Preserve EMAIL_PASS verbatim — passwords may contain leading or trailing spaces.
  const pass = typeof rawPass === 'string' ? rawPass : '';

  const parsedPort = parsePort(env.EMAIL_PORT);
  const parsedEncryption = parseEncryption(env.EMAIL_ENCRYPTION);
  const parsedSender = parseOptionalMailbox(env.EMAIL_SENDER);
  const parsedReplyTo = parseOptionalMailbox(env.EMAIL_REPLY_TO);

  const smtpRequested = Boolean(host || hostHasCrLf || user || userHasCrLf || pass);
  const problems: string[] = [];
  const warnings: EmailConfigWarning[] = [];

  if (!smtpRequested) {
    if (!parsedPort.valid) {
      warnings.push({ reason: 'invalid_port_ignored', field: 'EMAIL_PORT' });
    }
    if (!parsedEncryption.valid) {
      warnings.push({ reason: 'invalid_encryption_ignored', field: 'EMAIL_ENCRYPTION' });
    }
    if (!parsedSender.valid) {
      warnings.push({ reason: 'invalid_sender_ignored', field: 'EMAIL_SENDER' });
    }
    if (!parsedReplyTo.valid) {
      warnings.push({ reason: 'invalid_reply_to_ignored', field: 'EMAIL_REPLY_TO' });
    }

    return {
      host: '',
      port: parsedPort.value,
      user: '',
      pass: '',
      encryption: parsedEncryption.value,
      sender:
        parsedSender.provided && parsedSender.valid ? parsedSender.value : DEFAULT_EMAIL_SENDER,
      replyTo: parsedReplyTo.valid ? parsedReplyTo.value : '',
      senderConfigured: parsedSender.provided && parsedSender.valid,
      status: 'disabled',
      problems,
      warnings,
    };
  }

  if (!host && !hostHasCrLf) {
    problems.push('EMAIL_HOST is required when SMTP credentials are configured');
  } else if (!isValidEmailHost(rawHost ?? '')) {
    problems.push(
      'EMAIL_HOST must be a valid hostname or IP address without a protocol prefix, port, whitespace, or CR/LF',
    );
  }

  if (userHasCrLf) {
    problems.push('EMAIL_USER must not contain CR or LF characters');
  }
  if (passHasCrLf) {
    problems.push('EMAIL_PASS must not contain CR or LF characters');
  }

  const hasUser = Boolean(user || userHasCrLf);
  const hasPass = Boolean(pass);
  if (hasUser && !hasPass) {
    problems.push('EMAIL_PASS is required when EMAIL_USER is set');
  } else if (!hasUser && hasPass) {
    problems.push('EMAIL_USER is required when EMAIL_PASS is set');
  }

  if (!parsedPort.valid) {
    problems.push('EMAIL_PORT must be an integer between 1 and 65535');
  }
  if (!parsedEncryption.valid) {
    problems.push(`EMAIL_ENCRYPTION must be one of: ${EMAIL_ENCRYPTION_MODES.join(', ')}`);
  }
  if (!parsedSender.valid) {
    problems.push('EMAIL_SENDER must be a valid email address without CR or LF characters');
  }
  if (!parsedReplyTo.valid) {
    problems.push('EMAIL_REPLY_TO must be a valid email address without CR or LF characters');
  }

  const status = problems.length > 0 ? 'invalid' : 'configured';
  if (status === 'configured' && !parsedSender.provided) {
    warnings.push({ reason: 'sender_not_configured', field: 'EMAIL_SENDER' });
  }

  return {
    host,
    port: parsedPort.value,
    user,
    pass,
    encryption: parsedEncryption.value,
    sender: parsedSender.provided && parsedSender.valid ? parsedSender.value : DEFAULT_EMAIL_SENDER,
    replyTo: parsedReplyTo.valid ? parsedReplyTo.value : '',
    senderConfigured: parsedSender.provided && parsedSender.valid,
    status,
    problems,
    warnings,
  };
};

export const isEmailConfigured = (config?: EmailConfig): boolean => config?.status === 'configured';

/**
 * Translates a validated `EmailConfig` into Nodemailer pooled SMTP options.
 * Omits `auth` when credentials are empty (unauthenticated relays), sets explicit
 * timeouts, and disables Nodemailer's internal pool requeueing (`maxRequeues: 0`).
 */
export const buildEmailTransportOptions = (config: EmailConfig): EmailTransportOptions => {
  if (!isEmailConfigured(config)) {
    throw new EmailConfigNotSetError();
  }

  let secure: boolean;
  let ignoreTLS: boolean;
  let requireTLS: boolean;

  switch (config.encryption) {
    case 'tls':
      secure = true;
      ignoreTLS = false;
      requireTLS = false;
      break;
    case 'starttls':
      secure = false;
      ignoreTLS = false;
      requireTLS = true;
      break;
    case 'none':
      secure = false;
      ignoreTLS = true;
      requireTLS = false;
      break;
    default:
      secure = config.port === 465;
      ignoreTLS = false;
      requireTLS = false;
      break;
  }

  return {
    host: config.host,
    port: config.port,
    secure,
    ignoreTLS,
    requireTLS,
    ...(config.user && config.pass
      ? {
          auth: {
            user: config.user,
            pass: config.pass,
          },
        }
      : {}),
    pool: EMAIL_TRANSPORT_POOL,
    maxConnections: EMAIL_TRANSPORT_MAX_CONNECTIONS,
    maxRequeues: EMAIL_TRANSPORT_MAX_REQUEUES,
    dnsTimeout: EMAIL_DNS_TIMEOUT_MS,
    connectionTimeout: EMAIL_CONNECTION_TIMEOUT_MS,
    greetingTimeout: EMAIL_GREETING_TIMEOUT_MS,
    socketTimeout: EMAIL_SOCKET_TIMEOUT_MS,
  };
};
