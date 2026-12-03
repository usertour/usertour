import { Resolver, Mutation, Query, Args } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { LicenseInfoDTO } from './dtos/license-info.dto';
import { ProjectDTO } from './dtos/project.dto';
import { ProjectConfigDTO } from './dtos/project-config.dto';
import { ProjectDeletionPreflightDTO } from './dtos/project-deletion-preflight.dto';
import { ProjectDeletionService } from './services/project-deletion.service';
import { ProjectsService } from './services/projects.service';
import { CommonDTO } from '@/modules/auth/dtos/common.dto';
import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { UserDTO } from '@/modules/users/dtos/user.dto';
import { AuditWeb } from '@/modules/audit/decorators/audit.decorator';
import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { RequirePermission } from '@/modules/auth/permission/require-permission.decorator';
import { ScopeKind } from '@/modules/auth/permission/scope-resolver.registry';
import { Capability } from '@usertour/types';

@Resolver(() => ProjectDTO)
@UseGuards(PermissionGuard)
export class ProjectsResolver {
  constructor(
    private projectsService: ProjectsService,
    private projectDeletionService: ProjectDeletionService,
  ) {}

  @Query(() => ProjectConfigDTO)
  @RequirePermission({ capability: Capability.ProjectRead, scope: ScopeKind.Project })
  async getProjectConfig(@Args('projectId') projectId: string) {
    return this.projectsService.getProjectConfig(projectId);
  }

  @Query(() => LicenseInfoDTO, { nullable: true })
  @RequirePermission({ capability: Capability.BillingRead, scope: ScopeKind.Project })
  async getProjectLicenseInfo(@Args('projectId') projectId: string) {
    return this.projectsService.getProjectLicenseInfo(projectId);
  }

  @Mutation(() => ProjectDTO)
  @RequirePermission({ capability: Capability.ProjectManage, scope: ScopeKind.Project })
  // Same rationale as environment renames: a project rename/logo change has no
  // history anywhere else — the before snapshot is the only record.
  @AuditWeb({
    action: 'update',
    resourceType: 'project',
    resourceId: (a) => String(a.projectId),
  })
  async updateProject(
    @UserEntity() user: UserDTO,
    @Args('projectId') projectId: string,
    @Args('name', { nullable: true }) name?: string,
    @Args('logoUrl', { nullable: true }) logoUrl?: string,
  ) {
    return this.projectsService.updateProject(user.id, projectId, { name, logoUrl });
  }

  @Mutation(() => ProjectDTO)
  @RequirePermission({ capability: Capability.BillingManage, scope: ScopeKind.Project })
  // A license swap changes the project's entitlements — including the read gate
  // of the audit log itself. The license VALUE never lands in the row (it is a
  // SECRET_KEY); the entry records that it changed, by whom, when.
  @AuditWeb({
    action: 'update',
    resourceType: 'project',
    resourceId: (a) => String(a.projectId),
  })
  async updateProjectLicense(
    @UserEntity() user: UserDTO,
    @Args('projectId') projectId: string,
    @Args('license') license: string,
  ) {
    return this.projectsService.updateProjectLicense(user.id, projectId, license);
  }

  @Query(() => ProjectDeletionPreflightDTO)
  @RequirePermission({ capability: Capability.ProjectDelete, scope: ScopeKind.Project })
  async projectDeletionPreflight(@Args('projectId') projectId: string) {
    return this.projectDeletionService.getPreflight(projectId);
  }

  @Mutation(() => CommonDTO)
  @RequirePermission({ capability: Capability.ProjectDelete, scope: ScopeKind.Project })
  async requestProjectDeletionCode(
    @UserEntity() user: UserDTO,
    @Args('projectId') projectId: string,
  ) {
    return this.projectDeletionService.requestCode(projectId, user);
  }

  @Mutation(() => CommonDTO)
  @RequirePermission({ capability: Capability.ProjectDelete, scope: ScopeKind.Project })
  // Kept after purge: the before snapshot is the only record of what was
  // deleted, by whom and when.
  @AuditWeb({
    action: 'delete',
    resourceType: 'project',
    resourceId: (a) => String(a.projectId),
  })
  async deleteProject(
    @UserEntity() user: UserDTO,
    @Args('projectId') projectId: string,
    @Args('verificationCode', { nullable: true }) verificationCode?: string,
    @Args('confirmText', { nullable: true }) confirmText?: string,
  ) {
    return this.projectDeletionService.deleteProject(projectId, user, {
      verificationCode,
      confirmText,
    });
  }
}
