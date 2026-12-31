import type { EMAIL_ENCRYPTION_MODES } from '../constants/email.constant';

export type EmailEncryptionMode = (typeof EMAIL_ENCRYPTION_MODES)[number];
export type EmailConfigStatus = 'disabled' | 'configured' | 'invalid';

export interface EmailConfigWarning {
  reason: string;
  field: string;
}

export interface EmailConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  encryption: EmailEncryptionMode;
  sender: string;
  replyTo: string;
  senderConfigured: boolean;
  status: EmailConfigStatus;
  problems: string[];
  warnings: EmailConfigWarning[];
}

export interface EmailTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  ignoreTLS: boolean;
  requireTLS: boolean;
  auth?: {
    user: string;
    pass: string;
  };
  pool: boolean;
  maxConnections: number;
  maxRequeues: number;
  dnsTimeout: number;
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
}
