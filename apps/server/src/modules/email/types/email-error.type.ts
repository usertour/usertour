export type EmailDeliveryOutcome = 'success' | 'transient' | 'permanent' | 'unknown';
export type EmailErrorCategory = Exclude<EmailDeliveryOutcome, 'success'>;

export interface EmailDeliveryErrorDetails {
  category: EmailErrorCategory;
  code: string;
  command?: string;
  responseCode?: number;
  retryable: boolean;
}
