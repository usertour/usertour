import type { EmailTemplate } from './email-template.type';

export interface SendEmailInput {
  /** Stable diagnostic label. Subjects and message bodies may contain private data. */
  template: EmailTemplate;
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
}
