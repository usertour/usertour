import type { EmailTemplate } from './email-template.type';

export interface SendEmailInput {
  template: EmailTemplate;
  to: string;
  subject: string;
  html: string;
  /** Plain-text alternative for clients that do not render HTML. */
  text?: string;
  /** Overrides the configured EMAIL_SENDER. */
  from?: string;
  /** Overrides the configured EMAIL_REPLY_TO. */
  replyTo?: string;
}
