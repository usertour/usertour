/**
 * Emitted after a project's soft delete commits. Listeners own the side
 * effects that live outside the database transaction: ending the Stripe
 * subscription, dropping the project's live SDK connections.
 */
export const PROJECT_DELETED = 'project.deleted';
