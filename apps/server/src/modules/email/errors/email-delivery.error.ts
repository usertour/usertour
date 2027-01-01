type DeliveryCategory = 'transient' | 'permanent' | 'unknown';

/** Only allowlisted diagnostics can leave the transport, including through error stacks. */
export class EmailDeliveryError extends Error {
  constructor(
    readonly category: DeliveryCategory,
    readonly code: string,
    readonly command?: string,
    readonly responseCode?: number,
  ) {
    super(`Email delivery ${category}: ${code}`);
    this.name = 'EmailDeliveryError';
  }

  get retryable(): boolean {
    return this.category === 'transient';
  }
}
