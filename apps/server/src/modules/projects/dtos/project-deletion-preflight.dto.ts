import { Field, Int, ObjectType, registerEnumType } from '@nestjs/graphql';

import {
  type ProjectDeletionBlocker,
  ProjectDeletionBlockerType,
  type ProjectDeletionEnvironment,
  type ProjectDeletionPreflight,
  ProjectDeletionVerification,
} from '../types/project-deletion-preflight.type';

registerEnumType(ProjectDeletionVerification, { name: 'ProjectDeletionVerification' });
registerEnumType(ProjectDeletionBlockerType, { name: 'ProjectDeletionBlockerType' });

@ObjectType('ProjectDeletionEnvironment')
export class ProjectDeletionEnvironmentDTO implements ProjectDeletionEnvironment {
  @Field()
  id: string;

  @Field()
  name: string;
}

@ObjectType('ProjectDeletionBlocker')
export class ProjectDeletionBlockerDTO implements ProjectDeletionBlocker {
  @Field(() => ProjectDeletionBlockerType)
  type: ProjectDeletionBlockerType;

  @Field(() => String, { nullable: true })
  planType?: string | null;

  @Field(() => String, { nullable: true })
  interval?: string | null;
}

@ObjectType('ProjectDeletionPreflight')
export class ProjectDeletionPreflightDTO implements ProjectDeletionPreflight {
  @Field()
  projectName: string;

  @Field(() => [ProjectDeletionEnvironmentDTO])
  environments: ProjectDeletionEnvironmentDTO[];

  /** Empty when the project can be deleted. */
  @Field(() => [ProjectDeletionBlockerDTO])
  blockers: ProjectDeletionBlockerDTO[];

  @Field(() => ProjectDeletionVerification)
  verification: ProjectDeletionVerification;

  /**
   * Set when the subscription is already scheduled to cancel: deleting ends it
   * right away instead, with no refund for the rest of the period.
   */
  @Field(() => Date, { nullable: true })
  subscriptionCancelAt?: Date | null;

  @Field(() => Int)
  gracePeriodDays: number;
}
