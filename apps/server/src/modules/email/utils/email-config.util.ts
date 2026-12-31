import { isIP } from 'node:net';
import { Logger } from '@nestjs/common';
import { isFQDN } from 'class-validator';
import { z } from 'zod';
import { EMAIL_ENCRYPTION_MODES } from '../constants/email-encryption.constant';
import type { EmailConfig } from '../types/email-config.type';
import { isSingleMailbox } from './is-single-mailbox.util';

const encryptionSchema = z.enum(EMAIL_ENCRYPTION_MODES);
const DEFAULT_SENDER = 'Usertour <support@usertour.io>';
const hasLineBreak = (value = '') => /[\r\n]/.test(value);

/**
 * Only an unconfigured instance may fall back to project-name verification
 * on deletion. Broken SMTP settings must fail startup before that choice.
 */
export function parseEmailConfig(env: NodeJS.ProcessEnv): EmailConfig | null {
  const host = env.EMAIL_HOST?.trim() ?? '';
  const user = env.EMAIL_USER?.trim() ?? '';
  const pass = env.EMAIL_PASS ?? '';
  const portText = env.EMAIL_PORT?.trim() || '465';
  const port = Number(portText);
  const validPort = /^\d+$/.test(portText) && port >= 1 && port <= 65535;
  const mode = encryptionSchema.safeParse(env.EMAIL_ENCRYPTION?.trim().toLowerCase() || 'auto');

  // Inspect the raw credentials before trimming or treating the relay as anonymous.
  const problems: string[] = [];
  if (hasLineBreak(env.EMAIL_USER)) problems.push('EMAIL_USER must not contain line breaks');
  if (hasLineBreak(pass)) problems.push('EMAIL_PASS must not contain line breaks');
  if (!host && !user && !pass && !problems.length) {
    if (!validPort || !mode.success) {
      Logger.warn(
        {
          event: 'email.config.ignored',
          reason: 'Invalid EMAIL_PORT or EMAIL_ENCRYPTION while SMTP is disabled',
        },
        'EmailConfig',
      );
    }
    return null;
  }

  if (
    !host ||
    hasLineBreak(env.EMAIL_HOST) ||
    !(isIP(host) || isFQDN(host, { require_tld: false, allow_underscores: true }))
  ) {
    problems.push('EMAIL_HOST must be a hostname or IP address without a protocol or port');
  }
  if (!!user !== !!pass) problems.push('Set both EMAIL_USER and EMAIL_PASS or neither');
  if (!validPort) problems.push('EMAIL_PORT must be an integer from 1 to 65535');
  for (const key of ['EMAIL_SENDER', 'EMAIL_REPLY_TO'] as const) {
    const value = env[key] ?? '';
    if ((value.trim() || hasLineBreak(value)) && !isSingleMailbox(value)) {
      problems.push(`${key} must contain a single mailbox`);
    }
  }

  // Do not log raw environment values or validation errors that may include them.
  if (!mode.success || problems.length) {
    if (!mode.success) problems.push('EMAIL_ENCRYPTION must be auto, tls, starttls or none');
    Logger.error({ event: 'email.config.invalid', problems }, 'EmailConfig');
    throw new Error(`Invalid SMTP configuration: ${problems.join('. ')}`);
  }

  const sender = env.EMAIL_SENDER?.trim();
  if (!sender) {
    Logger.warn(
      {
        event: 'email.config.default_sender',
        reason: 'Set EMAIL_SENDER to a sender authorized by your SMTP provider',
      },
      'EmailConfig',
    );
  }
  return {
    host,
    port,
    encryption: mode.data,
    auth: user ? { user, pass } : undefined,
    sender: sender || DEFAULT_SENDER,
    replyTo: env.EMAIL_REPLY_TO?.trim() || undefined,
  };
}
