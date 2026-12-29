import type { Request } from 'express';
import { resolveOrigin } from '@/modules/common/utils/resolve-origin.util';
import { avatarFiles } from '@/modules/files/utils/avatar-file.util';
import { StorageService } from '@/modules/storage/services/storage.service';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'nestjs-prisma';
import { LicenseService } from '@/modules/license/services/license.service';
import {
  DisabledUserCannotJoinProjectError,
  EmailAlreadyRegistered,
  FeatureRequiresLicenseError,
  InstanceLicenseProjectLimitReachedError,
  InstanceLicenseRequiredError,
  InvalidContactEmailError,
  InvalidLicenseError,
  LastSystemAdminError,
  LicenseExpiredError,
  LicenseInstanceMismatchError,
  ParamsError,
  ProjectMemberAlreadyExistsError,
  ProjectMemberNotFoundError,
  ProjectNotFoundError,
  ProjectOwnerRequiresTransferError,
  SystemAdminMustEnable2FAFirstError,
  UserNotFoundError,
  ValidationError,
} from '@/modules/common/errors/errors';
import { LICENSE_FEATURE_TWO_FACTOR } from '@usertour/constants';
import {
  getDefaultSegments,
  initialization,
  initializationThemes,
} from '@/modules/projects/utils/project-initialization.util';
import { RolesScopeEnum } from '@/modules/auth/decorators/roles.decorator';
import { PasswordService } from '@/modules/auth/services/password.service';
import { TeamService } from '@/modules/team/services/team.service';
import { Role } from '@prisma/client';

@Injectable()
export class AdminService implements OnModuleInit {
  private readonly logger = new Logger(AdminService.name);
  private static readonly INSTANCE_SETTING_KEY = 'instance';

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private licenseService: LicenseService,
    private passwordService: PasswordService,
    private teamService: TeamService,
    private storage: StorageService,
  ) {}

  async onModuleInit() {
    // Default events/attributes backfill for existing projects is a deploy-time
    // data migration (prisma/seed.ts → project-defaults), not app runtime, so
    // it isn't done here — a failure there mustn't take the server down.
    const isSelfHostedMode = this.configService.get('globalConfig.isSelfHostedMode');
    if (isSelfHostedMode) {
      await this.ensureInstanceSetting();
    }
  }

  /**
   * Ensure exactly one InstanceSetting record exists with a stable instanceId.
   */
  private async ensureInstanceSetting() {
    const created = await this.prisma.instanceSetting.upsert({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
      create: { key: AdminService.INSTANCE_SETTING_KEY },
      update: {},
    });

    if (created.allowProjectLevelSubscriptionManagement === null) {
      const allowProjectLevelSubscriptionManagement = await this.hasAnyValidProjectScopeLicense();

      await this.prisma.instanceSetting.update({
        where: { key: AdminService.INSTANCE_SETTING_KEY },
        data: { allowProjectLevelSubscriptionManagement },
      });
    }

    this.logger.log(`Ensured instance setting with instanceId: ${created.instanceId}`);
  }

  private async hasAnyValidProjectScopeLicense() {
    const projects = await this.prisma.project.findMany({
      where: {
        deletedAt: null,
        license: {
          not: null,
        },
      },
      select: {
        id: true,
        license: true,
      },
    });

    for (const project of projects) {
      const payload = await this.getValidProjectLicensePayload(project.id, project.license);
      if (payload) {
        return true;
      }
    }

    return false;
  }

  // ============================================================================
  // Instance Settings
  // ============================================================================

  async getInstanceSetting() {
    return this.prisma.instanceSetting.findUnique({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
    });
  }

  async getOrCreateInstanceSetting() {
    return this.prisma.instanceSetting.upsert({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
      create: { key: AdminService.INSTANCE_SETTING_KEY },
      update: {},
    });
  }

  async getInstanceLicenseInfo() {
    const setting = await this.getInstanceSetting();
    if (!setting?.license) {
      return null;
    }

    try {
      const validationResult = await this.licenseService.validateLicense(setting.license);
      const payload = await this.licenseService.getLicensePayload(setting.license);
      const expirationInfo = await this.licenseService.getExpirationInfo(setting.license);

      // Instance license must have instance scope
      const scope = payload?.scope || (payload?.projectId ? 'project' : 'instance');
      if (scope !== 'instance') {
        return {
          payload,
          isValid: false,
          isExpired: false,
          error: 'License is not an instance-scope license',
          daysRemaining: null,
        };
      }

      // Validate instanceId matches
      if (payload?.instanceId !== setting.instanceId) {
        return {
          payload,
          isValid: false,
          isExpired: false,
          error: 'License instanceId does not match this instance',
          daysRemaining: null,
        };
      }

      return {
        payload,
        isValid: validationResult.isValid,
        isExpired: expirationInfo?.isExpired || false,
        error: validationResult.error || null,
        daysRemaining: expirationInfo?.daysUntilExpiration || null,
      };
    } catch {
      return null;
    }
  }

  async updateInstanceLicense(license: string) {
    const setting = await this.getOrCreateInstanceSetting();
    if (!setting) {
      throw new ParamsError('Instance setting not found');
    }

    // Validate license
    const validationResult = await this.licenseService.validateLicense(license);
    if (!validationResult.isValid) {
      throw new InvalidLicenseError();
    }

    const payload = await this.licenseService.getLicensePayload(license);
    if (!payload) {
      throw new InvalidLicenseError();
    }

    // Must be instance scope
    const scope =
      payload.scope || (payload.projectId && !payload.instanceId ? 'project' : 'instance');
    if (scope !== 'instance') {
      throw new InvalidLicenseError();
    }

    // Must match our instanceId
    if (payload.instanceId !== setting.instanceId) {
      throw new LicenseInstanceMismatchError();
    }

    // Check expiration
    const expirationInfo = await this.licenseService.getExpirationInfo(license);
    if (expirationInfo?.isExpired) {
      throw new LicenseExpiredError();
    }

    return this.prisma.instanceSetting.update({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
      data: { license },
    });
  }

  async updateInstanceGeneralSettings(
    name?: string,
    contactEmail?: string,
    allowProjectLevelSubscriptionManagement?: boolean,
  ) {
    const normalizedName = name?.trim() || null;
    const normalizedContactEmail = contactEmail?.trim().toLowerCase() || null;

    if (normalizedContactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedContactEmail)) {
      throw new InvalidContactEmailError();
    }

    return this.prisma.instanceSetting.upsert({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
      create: {
        key: AdminService.INSTANCE_SETTING_KEY,
        name: normalizedName,
        contactEmail: normalizedContactEmail,
        allowProjectLevelSubscriptionManagement,
      },
      update: {
        name: normalizedName,
        contactEmail: normalizedContactEmail,
        ...(allowProjectLevelSubscriptionManagement !== undefined
          ? { allowProjectLevelSubscriptionManagement }
          : {}),
      },
    });
  }

  async updateInstanceAuthenticationSettings(allowUserRegistration: boolean) {
    return this.prisma.instanceSetting.upsert({
      where: { key: AdminService.INSTANCE_SETTING_KEY },
      create: {
        key: AdminService.INSTANCE_SETTING_KEY,
        allowUserRegistration,
      },
      update: {
        allowUserRegistration,
      },
    });
  }

  async updateInstanceRequire2FA(actorUserId: string, value: boolean) {
    // Only the "turn ON" path is gated; turning off is always allowed so an
    // expiring/missing license can't permanently lock users out of the app.
    if (value) {
      const actor = await this.prisma.user.findUnique({
        where: { id: actorUserId },
        select: { twoFactorEnabled: true },
      });
      if (!actor?.twoFactorEnabled) {
        throw new SystemAdminMustEnable2FAFirstError();
      }

      const setting = await this.prisma.instanceSetting.findUnique({
        where: { key: AdminService.INSTANCE_SETTING_KEY },
        select: { license: true },
      });
      const licensed =
        !!setting?.license &&
        (await this.licenseService.hasFeature(setting.license, LICENSE_FEATURE_TWO_FACTOR));
      if (!licensed) {
        throw new FeatureRequiresLicenseError();
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const setting = await tx.instanceSetting.upsert({
        where: { key: AdminService.INSTANCE_SETTING_KEY },
        create: {
          key: AdminService.INSTANCE_SETTING_KEY,
          require2FA: value,
        },
        update: {
          require2FA: value,
        },
      });
      // When turning enforcement ON, push every non-enrolled user back through
      // the login flow by killing their refresh tokens. Their access token
      // keeps working for its TTL (~15min); the new server-side enrollment
      // guard rejects any GraphQL call in that window. Together this closes
      // the "user has valid session, ignores the policy" loophole.
      if (value) {
        const nonEnrolled = await tx.user.findMany({
          where: { twoFactorEnabled: false },
          select: { id: true },
        });
        if (nonEnrolled.length > 0) {
          await tx.refreshToken.deleteMany({
            where: {
              userId: { in: nonEnrolled.map((u) => u.id) },
            },
          });
        }
      }
      return setting;
    });
  }

  // ============================================================================
  // Users Management
  // ============================================================================

  private avatarUrl(user?: { files: { key: string }[] } | null, req?: Request) {
    const avatar = user?.files[0];
    return avatar
      ? this.storage.publicUrl(avatar.key, resolveOrigin(this.configService, req))
      : null;
  }

  async getAdminUsers(
    query?: string,
    page = 1,
    pageSize = 20,
    status?: string,
    role?: string,
    req?: Request,
  ) {
    const where: any = {};
    if (query) {
      where.OR = [
        { name: { contains: query, mode: 'insensitive' } },
        { email: { contains: query, mode: 'insensitive' } },
      ];
    }
    if (status === 'active') {
      where.disabled = false;
    } else if (status === 'disabled') {
      where.disabled = true;
    }
    if (role === 'systemAdmin') {
      where.isSystemAdmin = true;
    } else if (role === 'nonAdmin') {
      where.isSystemAdmin = false;
    }

    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          files: avatarFiles,
          projects: {
            where: { project: { deletedAt: null } },
            select: { id: true },
          },
        },
      }),
    ]);

    return {
      items: users.map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        avatarUrl: this.avatarUrl(user, req),
        createdAt: user.createdAt,
        isSystemAdmin: user.isSystemAdmin,
        disabled: user.disabled,
        projectCount: user.projects.length,
      })),
      total,
      page,
      pageSize,
    };
  }

  async createUser(name: string, email: string, password: string) {
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new EmailAlreadyRegistered();
    }

    const hashedPassword = await this.passwordService.hashPassword(password);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name,
          email,
          password: hashedPassword,
          isSystemAdmin: false,
          disabled: false,
        },
      });

      await tx.account.create({
        data: {
          type: 'email',
          userId: user.id,
          provider: 'email',
          providerAccountId: email,
        },
      });

      return user;
    });
  }

  async updateUserDisabled(userId: string, disabled: boolean) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError();
    }

    // Prevent disabling the last system admin
    if (user.isSystemAdmin && disabled) {
      const systemAdminCount = await this.prisma.user.count({
        where: { isSystemAdmin: true, disabled: false },
      });
      if (systemAdminCount <= 1) {
        throw new LastSystemAdminError();
      }
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: { disabled },
    });
  }

  async updateUserSystemAdmin(userId: string, isSystemAdmin: boolean) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError();
    }

    if (user.isSystemAdmin && !isSystemAdmin && !user.disabled) {
      const systemAdminCount = await this.prisma.user.count({
        where: { isSystemAdmin: true, disabled: false },
      });

      if (systemAdminCount <= 1) {
        throw new LastSystemAdminError();
      }
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: { isSystemAdmin },
    });
  }

  // ============================================================================
  // Projects Management
  // ============================================================================

  async getAdminProjects(
    query?: string,
    page = 1,
    pageSize = 20,
    usesInstanceLicense?: string,
    req?: Request,
  ) {
    const where: any = { deletedAt: null };
    if (query) {
      where.name = { contains: query, mode: 'insensitive' };
    }
    if (usesInstanceLicense === 'using') {
      where.usesInstanceLicense = true;
    } else if (usesInstanceLicense === 'notUsing') {
      where.usesInstanceLicense = false;
    }

    const instanceSetting = await this.getInstanceSetting();
    const instancePayload = await this.getValidInstanceLicensePayload(instanceSetting);
    const projects = await this.prisma.project.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        users: {
          include: { user: { include: { files: avatarFiles } } },
        },
      },
    });

    const total = await this.prisma.project.count({ where });
    const items = await Promise.all(
      projects.map(async (project) => {
        const owner = project.users.find((u) => u.role === 'OWNER');
        const licenseSource = await this.resolveProjectLicenseSource(
          project,
          instanceSetting,
          instancePayload,
        );

        return {
          id: project.id,
          name: project.name,
          createdAt: project.createdAt,
          ownerUserId: owner?.userId ?? null,
          ownerAvatarUrl: this.avatarUrl(owner?.user, req),
          ownerName: owner?.user?.name || null,
          ownerEmail: owner?.user?.email || null,
          memberCount: project.users.length,
          usesInstanceLicense: project.usesInstanceLicense,
          licenseSource,
        };
      }),
    );

    return { items, total, page, pageSize };
  }

  async getProjectsUsingInstanceLicenseCount(): Promise<number> {
    const setting = await this.getInstanceSetting();
    const instancePayload = await this.getValidInstanceLicensePayload(setting);
    if (!instancePayload) {
      return 0;
    }

    const projects = await this.prisma.project.findMany({
      where:
        instancePayload.projectLimit === null || instancePayload.projectLimit === undefined
          ? { deletedAt: null }
          : { deletedAt: null, usesInstanceLicense: true },
      select: { id: true, license: true },
    });

    const usage = await Promise.all(
      projects.map(async (project) => {
        const projectLicensePayload = await this.getValidProjectLicensePayload(
          project.id,
          project.license,
        );
        if (projectLicensePayload) {
          return 0;
        }

        if (instancePayload.projectLimit === null || instancePayload.projectLimit === undefined) {
          return 1;
        }

        return 1;
      }),
    );

    return usage.reduce<number>((sum, value) => sum + value, 0);
  }

  async isOverProjectLimit(): Promise<boolean> {
    const setting = await this.getInstanceSetting();
    const payload = await this.getValidInstanceLicensePayload(setting);
    const projectLimit = payload?.projectLimit;

    if (projectLimit === null || projectLimit === undefined) {
      return false;
    }

    const projectsUsingInstanceLicense = await this.getProjectsUsingInstanceLicenseCount();
    return projectsUsingInstanceLicense > projectLimit;
  }

  private async resolveProjectLicenseSource(
    project: {
      id: string;
      license: string | null;
      usesInstanceLicense: boolean;
    },
    instanceSetting: { instanceId: string; license: string | null } | null,
    instancePayload?: {
      plan?: string | null;
      projectLimit?: number | null;
      instanceId?: string | null;
    } | null,
  ): Promise<string> {
    // Check project-level license first
    const projectPayload = await this.getValidProjectLicensePayload(project.id, project.license);
    if (projectPayload) {
      return 'project';
    }

    // Check instance-level license
    if (
      instanceSetting?.license &&
      instancePayload &&
      (instancePayload.projectLimit === null ||
        instancePayload.projectLimit === undefined ||
        project.usesInstanceLicense)
    ) {
      return 'instance';
    }

    return 'none';
  }

  async updateProjectUsesInstanceLicense(projectId: string, enabled: boolean) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      select: { id: true, usesInstanceLicense: true, license: true },
    });
    if (!project) {
      throw new ProjectNotFoundError();
    }

    if (!enabled) {
      await this.prisma.project.update({
        where: { id: projectId },
        data: { usesInstanceLicense: false },
      });
      return true;
    }

    const instanceSetting = await this.getInstanceSetting();
    const instancePayload = await this.getValidInstanceLicensePayload(instanceSetting);
    if (!instancePayload) {
      throw new InstanceLicenseRequiredError();
    }

    const projectPayload = await this.getValidProjectLicensePayload(project.id, project.license);
    const projectLimit = instancePayload.projectLimit;

    if (projectLimit === null || projectLimit === undefined) {
      await this.prisma.project.update({
        where: { id: projectId },
        data: { usesInstanceLicense: enabled },
      });
      return true;
    }

    if (!projectPayload && projectLimit !== null && projectLimit !== undefined) {
      const projectsUsingInstanceLicense = await this.getProjectsUsingInstanceLicenseCount();
      const currentUsage =
        project.usesInstanceLicense && !projectPayload
          ? projectsUsingInstanceLicense - 1
          : projectsUsingInstanceLicense;

      if (currentUsage >= projectLimit) {
        throw new InstanceLicenseProjectLimitReachedError();
      }
    }

    await this.prisma.project.update({
      where: { id: projectId },
      data: { usesInstanceLicense: true },
    });
    return true;
  }

  private async getValidProjectLicensePayload(projectId: string, licenseToken: string | null) {
    if (!licenseToken) {
      return null;
    }

    const result = await this.licenseService.validateLicense(licenseToken);
    if (!result.isValid) {
      return null;
    }

    const payload = await this.licenseService.getLicensePayload(licenseToken);
    const scope = payload?.scope || (payload?.projectId ? 'project' : null);
    if (scope !== 'project' || payload?.projectId !== projectId) {
      return null;
    }

    return payload;
  }

  private async getValidInstanceLicensePayload(
    instanceSetting: { instanceId: string; license: string | null } | null,
  ) {
    if (!instanceSetting?.license) {
      return null;
    }

    const result = await this.licenseService.validateLicense(instanceSetting.license);
    if (!result.isValid) {
      return null;
    }

    const payload = await this.licenseService.getLicensePayload(instanceSetting.license);
    const scope = payload?.scope || (payload?.projectId ? 'project' : 'instance');
    if (scope !== 'instance' || payload?.instanceId !== instanceSetting.instanceId) {
      return null;
    }

    return payload;
  }

  // The frontend treats `userOnProject.actived === true` as "the project
  // I'm currently working in"; AppContext picks `projects.find(p => p.actived)`
  // and the rest of the admin shell renders blank when no row matches.
  // Each user must have exactly one active project — when adding the first
  // project for a user we have to set actived=true, but if they already
  // have an active project elsewhere we leave the new row inactive so we
  // don't yank them out of the project they were working in.
  private async resolveInitialActiveState(userId: string): Promise<boolean> {
    const hasActive = await this.prisma.userOnProject.findFirst({
      where: { userId, actived: true },
      select: { id: true },
    });
    return !hasActive;
  }

  async createProject(name: string, ownerUserId: string) {
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerUserId },
    });
    if (!owner) {
      throw new UserNotFoundError();
    }

    const actived = await this.resolveInitialActiveState(ownerUserId);

    const project = await this.prisma.project.create({
      data: {
        name,
        users: {
          create: [{ userId: ownerUserId, role: RolesScopeEnum.OWNER, actived }],
        },
        segments: {
          create: getDefaultSegments(),
        },
        environments: {
          create: [
            {
              name: 'Production',
              isPrimary: true,
            },
          ],
        },
        themes: { create: [...initializationThemes] },
        localizations: {
          create: [
            {
              locale: 'en-US',
              name: 'English',
              code: 'en-US',
              isDefault: true,
            },
          ],
        },
      },
      include: {
        environments: true,
      },
    });

    // Initialize project (attributes, etc.)
    await initialization(this.prisma, project.id);

    return project;
  }

  // ============================================================================
  // Project Count
  // ============================================================================

  async getProjectCount(): Promise<number> {
    return this.prisma.project.count({ where: { deletedAt: null } });
  }

  // ============================================================================
  // Project Members Management
  // ============================================================================

  private async requireLiveProject(projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      select: { id: true },
    });
    if (!project) {
      throw new ProjectNotFoundError();
    }
  }

  async getProjectMembers(projectId: string, req?: Request) {
    await this.requireLiveProject(projectId);

    const members = await this.prisma.userOnProject.findMany({
      where: { projectId },
      include: { user: { include: { files: avatarFiles } } },
      orderBy: { createdAt: 'desc' },
    });

    return members.map((m) => ({
      id: m.id,
      userId: m.userId,
      avatarUrl: this.avatarUrl(m.user, req),
      name: m.user?.name || null,
      email: m.user?.email || null,
      role: m.role,
      isOwner: m.role === Role.OWNER,
    }));
  }

  async addProjectMember(projectId: string, userId: string, role: string) {
    await this.requireLiveProject(projectId);

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UserNotFoundError();
    }
    if (user.disabled) {
      throw new DisabledUserCannotJoinProjectError();
    }

    if (role !== Role.ADMIN && role !== Role.EDITOR && role !== Role.VIEWER) {
      throw new ValidationError('Invalid project member role');
    }

    const existingMember = await this.prisma.userOnProject.findFirst({
      where: { userId, projectId },
    });
    if (existingMember) {
      throw new ProjectMemberAlreadyExistsError();
    }

    const actived = await this.resolveInitialActiveState(userId);

    return this.prisma.userOnProject.create({
      data: {
        userId,
        projectId,
        role: role as Role,
        actived,
      },
    });
  }

  private async requireLiveProjectMember(projectId: string, userId: string) {
    await this.requireLiveProject(projectId);
    const member = await this.prisma.userOnProject.findFirst({
      where: { userId, projectId, project: { deletedAt: null } },
    });
    if (!member) {
      throw new ProjectMemberNotFoundError();
    }
    return member;
  }

  /**
   * Same rules as the project's own team management (TeamService): the OWNER
   * row moves only through transfer, and the publish whitelist follows the
   * role — an EDITOR set from here starts with an empty whitelist, any other
   * role carries none.
   */
  async changeProjectMemberRole(projectId: string, userId: string, role: string) {
    if (role !== Role.ADMIN && role !== Role.EDITOR && role !== Role.VIEWER) {
      throw new ValidationError('Invalid project member role');
    }
    const userOnProject = await this.requireLiveProjectMember(projectId, userId);
    if (userOnProject.role === Role.OWNER) {
      throw new ProjectOwnerRequiresTransferError();
    }
    await this.teamService.changeTeamMemberRole(userId, projectId, role);
    return this.prisma.userOnProject.findFirstOrThrow({ where: { userId, projectId } });
  }

  async transferProjectOwnership(projectId: string, userId: string) {
    await this.requireLiveProjectMember(projectId, userId);
    await this.teamService.transferOwnership(projectId, userId);
    return this.prisma.userOnProject.findFirstOrThrow({ where: { userId, projectId } });
  }

  async removeProjectMember(projectId: string, userId: string) {
    const userOnProject = await this.requireLiveProjectMember(projectId, userId);
    if (userOnProject.role === Role.OWNER) {
      throw new ProjectOwnerRequiresTransferError();
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.userOnProject.delete({ where: { id: userOnProject.id } });
      // If the member was active in this project, activate another project
      if (userOnProject.actived) {
        const other = await tx.userOnProject.findFirst({
          where: { userId, project: { deletedAt: null } },
        });
        if (other) {
          await tx.userOnProject.update({
            where: { id: other.id },
            data: { actived: true },
          });
        }
      }
      return true;
    });
  }
}
