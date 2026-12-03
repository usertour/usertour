/** How the OWNER proves intent before a delete is accepted. */
export enum ProjectDeletionVerification {
  /** A one-time code mailed to the OWNER. */
  EMAIL_CODE = 'EMAIL_CODE',
  /** SMTP isn't configured (self-hosted): type the project name instead. */
  TYPE_NAME = 'TYPE_NAME',
}

/** Why a project cannot be deleted right now. */
export enum ProjectDeletionBlockerType {
  ACTIVE_SUBSCRIPTION = 'ACTIVE_SUBSCRIPTION',
}

export type ProjectDeletionEnvironment = {
  id: string;
  name: string;
};

export type ProjectDeletionBlocker = {
  type: ProjectDeletionBlockerType;
  planType?: string | null;
  interval?: string | null;
};

export type ProjectDeletionPreflight = {
  projectName: string;
  environments: ProjectDeletionEnvironment[];
  /** Empty when the project can be deleted. */
  blockers: ProjectDeletionBlocker[];
  verification: ProjectDeletionVerification;
  /**
   * Set when the subscription is already scheduled to cancel: deleting ends it
   * right away instead, with no refund for the rest of the period.
   */
  subscriptionCancelAt?: Date | null;
  gracePeriodDays: number;
};
