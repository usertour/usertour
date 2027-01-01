import type { EMAIL_ENCRYPTION_MODES } from '../constants/email-encryption.constant';

export interface EmailConfig {
  host: string;
  port: number;
  encryption: (typeof EMAIL_ENCRYPTION_MODES)[number];
  auth?: { user: string; pass: string };
  sender: string;
  replyTo?: string;
}
