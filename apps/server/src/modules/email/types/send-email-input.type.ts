export type EmailTemplate =
  | 'verify-email'
  | 'reset-password'
  | 'invite-team-member'
  | 'project-deletion-code'
  | 'project-deleted'
  | 'webhook-auto-disabled'
  | 'integration-auto-disabled';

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
