/**
 * Subscription statuses that still bill or can still bill. A project holding
 * one is not deletable until the OWNER cancels it, unless the cancellation is
 * already scheduled (cancelAt set).
 */
export const BILLING_SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due', 'unpaid'];
