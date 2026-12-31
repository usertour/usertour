import type { EmailDeliveryErrorDetails, EmailErrorCategory } from '../types/email-error.type';

/**
 * Sanitized SMTP delivery error surfaced outside EmailModule.
 *
 * Carries only allowlisted diagnostic fields — never raw SMTP responses,
 * credentials, recipient addresses, or unredacted cause chains — so logs,
 * GraphQL formatError, and BullMQ failedReason cannot leak sensitive data.
 */
export class EmailDeliveryError extends Error {
  readonly category: EmailErrorCategory;
  readonly code: string;
  readonly command?: string;
  readonly responseCode?: number;
  readonly retryable: boolean;

  constructor(details: EmailDeliveryErrorDetails) {
    const parts = [`${details.category}:${details.code}`];
    if (details.command) {
      parts.push(details.command);
    }
    if (details.responseCode !== undefined) {
      parts.push(String(details.responseCode));
    }
    super(`Email delivery failed (${parts.join('/')})`);
    this.name = 'EmailDeliveryError';
    this.category = details.category;
    this.code = details.code;
    this.command = details.command;
    this.responseCode = details.responseCode;
    this.retryable = details.retryable;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  get details(): EmailDeliveryErrorDetails {
    return {
      category: this.category,
      code: this.code,
      ...(this.command !== undefined ? { command: this.command } : {}),
      ...(this.responseCode !== undefined ? { responseCode: this.responseCode } : {}),
      retryable: this.retryable,
    };
  }
}
