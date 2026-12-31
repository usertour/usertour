import { isIP } from 'node:net';
import { Logger } from '@nestjs/common';
import { isEmail, isFQDN } from 'class-validator';
import { z } from 'zod';

const encryptionSchema = z.enum(['auto', 'tls', 'starttls', 'none']);
const DEFAULT_SENDER = 'Usertour <support@usertour.io>';

export interface EmailConfig {
  host: string;
  port: number;
  encryption: z.infer<typeof encryptionSchema>;
  auth?: { user: string; pass: string };
  sender: string;
  replyTo?: string;
}

// Validate the address separately. Display-name parsing alone can interpret the
// first recipient of an address list as the second recipient's display name.
export function isSingleMailbox(value: string): boolean {
  if (/[\r\n]/.test(value)) return false;
  const mailbox = value.trim();
  const named = /^(?:"[^"]+"|[^"<>@,;:]+)\s*<([^<>]+)>$/.exec(mailbox);
  return isEmail(named?.[1] ?? mailbox, { require_tld: false });
}

function readMailbox(
  env: NodeJS.ProcessEnv,
  name: 'EMAIL_SENDER' | 'EMAIL_REPLY_TO',
): string | undefined {
  const raw = env[name] ?? '';
  if (!raw.trim() && !/[\r\n]/.test(raw)) return undefined;
  if (!isSingleMailbox(raw)) invalid(`${name} must contain a single mailbox`);
  return raw.trim();
}

function invalid(reason: string): never {
  Logger.error({ event: 'email.config.invalid', reason }, 'EmailConfig');
  throw new Error(`Invalid SMTP configuration: ${reason}`);
}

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

  if (!host && !user && !pass) {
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
    /[\r\n]/.test(env.EMAIL_HOST) ||
    !(isIP(host) || isFQDN(host, { require_tld: false, allow_underscores: true }))
  ) {
    invalid('EMAIL_HOST must be a hostname or IP address without a protocol or port');
  }
  if (!!user !== !!pass) invalid('Set both EMAIL_USER and EMAIL_PASS or neither');
  if (!validPort) invalid('EMAIL_PORT must be an integer from 1 to 65535');
  if (!mode.success) invalid('EMAIL_ENCRYPTION must be auto, tls, starttls or none');

  const sender = readMailbox(env, 'EMAIL_SENDER');
  const replyTo = readMailbox(env, 'EMAIL_REPLY_TO');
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
    sender: sender ?? DEFAULT_SENDER,
    replyTo,
  };
}
