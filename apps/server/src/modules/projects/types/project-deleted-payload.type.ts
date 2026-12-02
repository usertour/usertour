/** Payload of PROJECT_DELETED. */
export type ProjectDeletedPayload = {
  projectId: string;
  environmentIds: string[];
  /** The Stripe subscription still attached at delete time, if any. */
  subscriptionId: string | null;
};
