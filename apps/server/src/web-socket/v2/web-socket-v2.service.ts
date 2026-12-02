import { BizService } from '@/modules/biz/services/biz.service';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Environment, BizUser } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';
import { BIZ_EVENT_TRACKED, BizEventTrackedPayload } from '@/modules/webhooks/types/webhook.type';
import {
  UpsertUserDto,
  UpsertAck,
  UpsertCompanyDto,
  RejectedAttributeWrite,
  GoToStepDto,
  ClickChecklistTaskDto,
  HideChecklistDto,
  ShowChecklistDto,
  TooltipTargetMissingDto,
  TrackEventDto,
  StartContentDto,
  EndContentDto,
  FireConditionWaitTimerDto,
  SocketAuthData,
  ActivateLauncherDto,
  DismissLauncherDto,
  TrackTrackerEventDto,
  OpenResourceCenterDto,
  CloseResourceCenterDto,
  ClickResourceCenterDto,
  ListResourceCenterBlockContentDto,
  ResourceCenterBlockContentItem,
  ResourceCenterBlock,
  ResourceCenterBlockType,
  ContentDataType,
  ClientContext,
  contentEndReason,
  AnswerQuestionDto,
  BizEvents,
  ClientCondition,
  CustomContentSession,
  ListAnnouncementsResult,
  GetAnnouncementDto,
  AnnouncementDetail,
  AnnouncementSeenSource,
  MarkAnnouncementsSeenDto,
  AnnouncementListItem,
  AnnouncementData,
  ClickButtonDto,
} from '@usertour/types';
import { ANNOUNCEMENT_SEEN_SOURCES } from '@usertour/constants';
import { WebSocketContext } from './web-socket-v2.dto';
import { Socket, Server } from 'socket.io';
import { SocketDataService } from '../core/socket-data.service';
import { ContentCancelContext } from '../types/content-cancel-context.type';
import { ContentStartContext } from '../types/content-start-context.type';
import { SocketData } from '@/modules/delivery/types/socket-data.type';
import {
  EventTrackingService,
  RESERVED_EVENT_CODE_NAMES,
} from '@/modules/delivery/services/event-tracking.service';
import { ContentOrchestratorService } from '@/web-socket/core/content-orchestrator.service';
import { RoomSyncJob } from '@/web-socket/core/room-sync.service';
import { AnnouncementService } from '@/modules/delivery/services/announcement.service';
import { ContentDataService } from '@/modules/delivery/services/content-data.service';
import { ProjectCacheService } from '@/modules/common/services/project-cache.service';
import { IdentityVerificationService } from '@/modules/common/services/identity-verification.service';
import {
  buildExternalUserRoomId,
  getSocketId,
  sanitizeClientConditions,
  sanitizeSdkVersion,
  sanitizeWaitTimers,
  sanitizeCapabilities,
} from '../utils/websocket.util';
import {
  assignClientContext,
  buildAnnouncementSeenEventData,
} from '@/modules/delivery/utils/event.util';

@Injectable()
export class WebSocketV2Service {
  private readonly logger = new Logger(WebSocketV2Service.name);

  constructor(
    private prisma: PrismaService,
    private bizService: BizService,
    private eventTrackingService: EventTrackingService,
    private readonly contentOrchestratorService: ContentOrchestratorService,
    private readonly announcementService: AnnouncementService,
    private readonly contentDataService: ContentDataService,
    private readonly socketDataService: SocketDataService,
    private readonly cache: ProjectCacheService,
    private readonly identityVerificationService: IdentityVerificationService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // ============================================================================
  // Socket Data Management Methods
  // ============================================================================

  /**
   * Get socket data from Redis, memoized per request scope so the
   * 8+ orchestrator reads in one EndBatch coalesce into a single Redis GET.
   * SocketDataService.set/delete invalidate the memo so post-write reads
   * return the new state.
   */
  async getSocketData(socket: Socket): Promise<SocketData | null> {
    return this.cache.memoize(this.cache.memoKeys.socketData(getSocketId(socket)), () =>
      this.socketDataService.get(socket),
    );
  }

  /**
   * Update socket data in Redis
   * @param socket - The socket instance
   * @param updates - Partial data to update
   * @returns Promise<boolean>
   */
  private async updateSocketData(socket: Socket, updates: Partial<SocketData>): Promise<boolean> {
    return await this.socketDataService.set(socket, updates, true);
  }

  /**
   * Fetch environment by token
   * @param token - The token
   * @returns The environment or null if not found
   */
  private async fetchEnvironmentByToken(token: string): Promise<Environment | null> {
    // `deleted: false` is part of the credential check — a deleted environment's
    // SDK token must stop authenticating (see web-socket.guard for the full note),
    // and so must every token of a deleted project.
    return await this.prisma.environment.findFirst({
      where: { token, deleted: false, project: { deletedAt: null } },
    });
  }

  /**
   * Initialize and validate socket data from socket handshake auth
   * Creates the user if it doesn't exist (ensures bizUserId is always set on successful connection)
   * @param auth - Authentication data from socket handshake
   * @returns Initialized SocketData or null if validation fails
   */
  async initializeSocketData(auth: SocketAuthData): Promise<SocketData | null> {
    const { externalUserId, externalCompanyId, clientContext, token } = auth;
    // Client-declared, so taken only where well formed (a malformed entry
    // would throw in every later evaluation of this connection).
    const clientConditions = sanitizeClientConditions(auth.clientConditions);

    // Validate required fields
    if (!externalUserId || !token) {
      return null;
    }

    // Fetch and validate environment
    const environment = await this.fetchEnvironmentByToken(token);
    if (!environment) {
      return null;
    }
    const environmentId = environment.id;

    // Identity verification (ADR 0008/0009): the claimed identity must be
    // proven before ensureBizUser persists it. Verdict handling and rejection
    // logging live in the IdentityVerificationService.
    const identityAccepted = await this.identityVerificationService.verifyConnectionIdentity(
      environment,
      externalUserId,
      externalCompanyId,
      auth.identityToken,
    );
    if (!identityAccepted) {
      return null;
    }

    // Ensure user exists - guarantees bizUserId is always set on successful connection
    // ensureBizUser will throw if creation fails, caught by gateway's try-catch
    const bizUser = await this.bizService.ensureBizUser(externalUserId, environmentId);

    const bizCompany = externalCompanyId
      ? await this.bizService.getBizCompany(externalCompanyId, environmentId)
      : null;

    // Build base socket data. Wait timers come back from the client on a
    // reconnect (ADR 0018 §6), client-declared like clientConditions: a
    // running timer keeps its remaining time on the SDK's clock, a fired one
    // is honoured on the first evaluation.
    const socketData: SocketData = {
      environment,
      externalUserId,
      clientContext,
      sdkVersion: sanitizeSdkVersion(auth.sdkVersion),
      capabilities: sanitizeCapabilities(auth.capabilities),
      externalCompanyId,
      waitTimers: sanitizeWaitTimers(auth.waitTimers),
      clientConditions,
      bizUserId: bizUser.id,
      bizCompanyId: bizCompany?.id,
    };

    // Initialize and assign sessions
    return await this.initializeSessions(socketData, auth);
  }

  /**
   * Initialize and assign sessions to socket data
   * @param socketData - The socket data to update
   * @param auth - Authentication data containing session IDs
   * @returns The socket data with initialized sessions
   */
  private async initializeSessions(
    socketData: SocketData,
    auth: SocketAuthData,
  ): Promise<SocketData> {
    const {
      flowSessionId,
      checklistSessionId,
      bannerSessionId,
      resourceCenterSessionId,
      launchers = [],
      embeds = [],
    } = auth;

    // Initialize sessions in parallel (singleton sessions and launchers can be initialized concurrently)
    const [
      flowSession,
      checklistSession,
      bannerSession,
      resourceCenterSession,
      launcherSessions,
      embedSessions,
    ] = await Promise.all([
      flowSessionId ? this.initializeSessionById(socketData, flowSessionId) : Promise.resolve(null),
      checklistSessionId
        ? this.initializeSessionById(socketData, checklistSessionId)
        : Promise.resolve(null),
      bannerSessionId
        ? this.initializeSessionById(socketData, bannerSessionId)
        : Promise.resolve(null),
      resourceCenterSessionId
        ? this.initializeSessionById(socketData, resourceCenterSessionId)
        : Promise.resolve(null),
      launchers.length > 0
        ? this.initializeLauncherSessions(socketData, launchers)
        : Promise.resolve([]),
      embeds.length > 0 ? this.initializeEmbedSessions(socketData, embeds) : Promise.resolve([]),
    ]);

    // Assign sessions to socket data if they exist
    if (flowSession) {
      socketData.flowSession = flowSession;
    }
    if (checklistSession) {
      socketData.checklistSession = checklistSession;
    }
    if (bannerSession) {
      socketData.bannerSession = bannerSession;
    }
    if (resourceCenterSession) {
      socketData.resourceCenterSession = resourceCenterSession;
    }
    if (launcherSessions.length > 0) {
      socketData.launcherSessions = launcherSessions;
    }
    if (embedSessions.length > 0) {
      socketData.embedSessions = embedSessions;
    }

    return socketData;
  }

  // ============================================================================
  // Business Data Operation Methods
  // ============================================================================

  /**
   * Upsert business users
   * @param context - The web socket context
   * @param data - The data to upsert
   * @returns The upserted business users
   */
  async upsertBizUsers(context: WebSocketContext, data: UpsertUserDto): Promise<UpsertAck | false> {
    const { socket, socketData } = context;
    const { environment } = socketData;

    const { externalUserId, attributes = {} } = data;

    // The WS handshake authenticates a specific externalUserId; subsequent
    // writes must target that same user. Trusting the payload's
    // externalUserId allows a misbehaving client (or a stale message buffered
    // before the connection was reauthed as a different user) to cross
    // identities, leaking the previous user's writes onto the current
    // session's socketData.
    if (externalUserId !== socketData.externalUserId) {
      this.logger.warn(
        `[WS] UpsertUser payload names a different user than socket ${socket.id} authenticated as; rejecting`,
      );
      return false;
    }

    // The write is planned outside a transaction and applied in one of its
    // own under the row lock (ADR 0017 §4); an identify that changes nothing
    // opens none.
    const rejected: RejectedAttributeWrite[] = [];
    const bizUser = await this.bizService.withEntityChangeEmit(environment.id, () =>
      this.bizService.upsertBizUser(environment.id, externalUserId, attributes, { rejected }),
    );
    if (!bizUser) {
      await this.socketDataService.delete(socket);
      this.logger.error(`Failed to upsert business user for socket ${socket.id}`);
      return false;
    }
    const stored = await this.updateSocketData(socket, { externalUserId, bizUserId: bizUser.id });
    // The acknowledgement names the keys that were refused (ADR 0020 §6): the
    // accepted ones are written, the host learns about the rest.
    return stored ? { ok: true, rejected } : false;
  }

  /**
   * Upsert business companies
   * @param context - The web socket context
   * @param data - The data to upsert
   * @returns The upserted business companies
   */
  async upsertBizCompanies(
    context: WebSocketContext,
    data: UpsertCompanyDto,
  ): Promise<UpsertAck | false> {
    const { socket, socketData } = context;
    const { environment } = socketData;

    const { externalCompanyId, externalUserId, attributes = {}, membership = {}, token } = data;

    // Same identity guard as upsertBizUsers: the user the connection is
    // authenticated as is the only user this socket can write for. The
    // company id may legitimately switch via group(), so it is not validated
    // here.
    if (externalUserId !== socketData.externalUserId) {
      this.logger.warn(
        `[WS] UpsertCompany payload names a different user than socket ${socket.id} authenticated as; rejecting`,
      );
      return false;
    }

    // Membership verification (ADR 0008/0009): the company may switch per
    // group() call, so unlike the user identity it must be proven per
    // message — the token's companyId claim has to match this payload.
    const membershipAccepted = await this.identityVerificationService.verifyGroupClaim(
      environment,
      externalUserId,
      externalCompanyId,
      token,
    );
    if (!membershipAccepted) {
      return false;
    }

    const rejected: RejectedAttributeWrite[] = [];
    const bizCompany = await this.bizService.withEntityChangeEmit(environment.id, () =>
      // The company and the membership are planned outside a transaction and
      // applied in one of their own, so the post-commit emit contract ("all
      // committed or all thrown") holds; a group() that changes neither opens
      // none.
      this.bizService.upsertBizCompanyGroup(
        environment.id,
        externalCompanyId,
        externalUserId,
        attributes,
        membership,
        { rejected },
      ),
    );

    if (!bizCompany) {
      await this.socketDataService.delete(socket);
      this.logger.error(`Failed to upsert business company for socket ${socket.id}`);
      return false;
    }
    const stored = await this.updateSocketData(socket, {
      externalCompanyId,
      bizCompanyId: bizCompany.id,
    });
    return stored ? { ok: true, rejected } : false;
  }

  /**
   * Update socket context
   * @param context - The web socket context
   * @param clientContext - The socket context
   * @returns True if the socket context was updated successfully
   */
  async updateClientContext(
    context: WebSocketContext,
    clientContext: ClientContext,
  ): Promise<boolean> {
    const { socket } = context;
    return await this.updateSocketData(socket, { clientContext });
  }

  // ============================================================================
  // Content Management Methods
  // ============================================================================

  /**
   * Start content
   * @param context - The web socket context
   * @param startContentDto - The parameters for the start content event
   * @returns True if the content was started successfully
   */
  async startContent(
    context: WebSocketContext,
    startContentDto: StartContentDto,
  ): Promise<boolean> {
    const { server, socket, socketData } = context;

    const { contentId } = startContentDto;
    const content = await this.prisma.content.findUnique({
      where: { id: contentId },
    });
    // Check if the content exists
    if (!content) return false;
    const contentType = content.type as ContentDataType;
    const startContentContext: ContentStartContext = {
      server,
      socket,
      contentType,
      socketData,
      options: startContentDto,
    };
    if (contentType === ContentDataType.LAUNCHER || contentType === ContentDataType.EMBED) {
      return await this.contentOrchestratorService.startContentBatch(startContentContext);
    }
    // Start the content
    const success = await this.contentOrchestratorService.startContent(startContentContext);
    await this.contentOrchestratorService.toggleContents(context);
    return success;
  }

  /**
   * End content
   * @param context - The web socket context
   * @param endContentDto - The end content DTO
   * @returns True if the event was tracked successfully
   */
  async endContent(context: WebSocketContext, endContentDto: EndContentDto): Promise<boolean> {
    const { server, socket } = context;
    const { sessionId, endReason } = endContentDto;

    // Handle checklist completed events before dismiss
    // Some state must be updated before dismiss since session info cannot be updated after
    await this.contentOrchestratorService.handleChecklistCompletedEvents(socket);

    const success = await this.contentOrchestratorService.cancelContent({
      server,
      socket,
      sessionId,
      unsetCurrentSession: false,
      cancelOtherSessions: true,
      endReason,
    });
    await this.contentOrchestratorService.toggleContents(context);
    return success;
  }

  /**
   * End all content
   * @param context - The web socket context
   * @returns True if the all content was ended successfully
   */
  async endAllContent(context: WebSocketContext): Promise<boolean> {
    const { server, socket, socketData } = context;
    const {
      flowSession,
      checklistSession,
      bannerSession,
      resourceCenterSession,
      launcherSessions = [],
      embedSessions = [],
    } = socketData;

    // Collect all sessions to cancel
    const sessionsToCancel: CustomContentSession[] = [];
    if (flowSession) {
      sessionsToCancel.push(flowSession);
    }
    if (checklistSession) {
      sessionsToCancel.push(checklistSession);
    }
    if (bannerSession) {
      sessionsToCancel.push(bannerSession);
    }
    if (resourceCenterSession) {
      sessionsToCancel.push(resourceCenterSession);
    }
    sessionsToCancel.push(...launcherSessions);
    sessionsToCancel.push(...embedSessions);

    if (sessionsToCancel.length === 0) {
      return true;
    }

    const endContentContext: Omit<ContentCancelContext, 'sessionId'> = {
      server,
      socket,
      endReason: contentEndReason.END_FROM_PROGRAM,
      unsetCurrentSession: true,
      cancelOtherSessions: true,
    };

    // Cancel all sessions (cancelContent now supports all content types)
    await Promise.allSettled(
      sessionsToCancel
        .filter((session) => session.id != null)
        .map((session) => {
          const context: ContentCancelContext = {
            ...endContentContext,
            sessionId: session.id!,
          };
          return this.contentOrchestratorService.cancelContent(context);
        }),
    );

    return true;
  }

  /**
   * End batch
   * @param context - The web socket context
   * @returns True if the batch was ended successfully
   */
  async endBatch(context: WebSocketContext): Promise<boolean> {
    return await this.contentOrchestratorService.toggleContents(context);
  }

  // ============================================================================
  // Event Tracking Methods
  // ============================================================================

  /**
   * Track a custom event from the SDK (`usertour.track`). Registration of the
   * definition and its attributes is the shared ingest core, so the built-in
   * event names are refused here exactly as on the v2 track endpoint: a page
   * holding only the public environment token must not be able to forge a
   * "flow_completed" (analytics, and every webhook or Zap listening on it).
   * The socket contract has no error channel — a refusal is `false` plus a
   * server-side log naming the event.
   */
  async trackEvent(context: WebSocketContext, trackEventDto: TrackEventDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, bizUserId, bizCompanyId, clientContext } = socketData;
    const { projectId } = environment;

    const { name, attributes, userOnly } = trackEventDto;

    if (RESERVED_EVENT_CODE_NAMES.has(name)) {
      this.logger.warn(
        `Refused SDK track of built-in event "${name}" (project ${projectId}, user ${bizUserId}).`,
      );
      return false;
    }

    const mergedAttributes = assignClientContext(attributes ?? {}, clientContext);
    const { event, data } = await this.eventTrackingService.registerCustomEvent(
      projectId,
      name,
      mergedAttributes,
    );

    const createdBizEvent = await this.prisma.bizEvent.create({
      data: {
        bizUserId,
        eventId: event.id,
        data: Object.keys(data).length > 0 ? data : undefined,
        bizSessionId: null,
        contentId: null,
        versionId: null,
        bizCompanyId: userOnly === true ? null : (bizCompanyId ?? null),
      },
    });

    const trackedPayload: BizEventTrackedPayload = {
      environmentId: environment.id,
      bizEventIds: [createdBizEvent.id],
    };
    this.eventEmitter.emit(BIZ_EVENT_TRACKED, trackedPayload);

    await this.contentOrchestratorService.toggleContents(context);
    return true;
  }

  /**
   * Go to step
   * @param context - The web socket context
   * @param params - The parameters for the go to step event
   * @returns True if the event was tracked successfully
   */
  async goToStep(context: WebSocketContext, params: GoToStepDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    // The session's content type picks the event (flow step / embed step)
    return await this.eventTrackingService.trackStepSeen({
      sessionId: params.sessionId,
      environment,
      clientContext,
      stepId: params.stepId,
    });
  }

  /**
   * Answer question
   * @param context - The web socket context
   * @param params - The parameters for the answer question event
   * @returns True if the event was tracked successfully
   */
  async answerQuestion(context: WebSocketContext, params: AnswerQuestionDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    const success = await this.eventTrackingService.trackEventByType(BizEvents.QUESTION_ANSWERED, {
      sessionId: params.sessionId,
      environment,
      clientContext,
      answer: params,
    });
    await this.contentOrchestratorService.toggleContents(context, [
      ContentDataType.FLOW,
      ContentDataType.EMBED,
    ]);

    return success;
  }

  /**
   * Click checklist task
   * @param context - The web socket context
   * @param params - The parameters for the click checklist task event
   * @returns True if the event was tracked successfully
   */
  async clickChecklistTask(
    context: WebSocketContext,
    params: ClickChecklistTaskDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.CHECKLIST_TASK_CLICKED, {
      sessionId: params.sessionId,
      environment,
      clientContext,
      taskId: params.taskId,
    });
  }

  /**
   * Hide checklist
   * @param context - The web socket context
   * @param params - The parameters for the hide checklist event
   * @returns True if the event was tracked successfully
   */
  async hideChecklist(context: WebSocketContext, params: HideChecklistDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.CHECKLIST_HIDDEN, {
      sessionId: params.sessionId,
      environment,
      clientContext,
    });
  }

  /**
   * Show checklist
   * @param context - The web socket context
   * @param params - The parameters for the show checklist event
   * @returns True if the event was tracked successfully
   */
  async showChecklist(context: WebSocketContext, params: ShowChecklistDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.CHECKLIST_SEEN, {
      sessionId: params.sessionId,
      environment,
      clientContext,
    });
  }

  /**
   * Report tooltip target missing
   * @param context - The web socket context
   * @param params - The parameters for the tooltip target missing event
   * @returns True if the event was tracked successfully
   */
  async reportTooltipTargetMissing(
    context: WebSocketContext,
    params: TooltipTargetMissingDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.TOOLTIP_TARGET_MISSING, {
      sessionId: params.sessionId,
      environment,
      clientContext,
      stepId: params.stepId,
    });
  }

  /**
   * Activate launcher
   * @param context - The web socket context
   * @param params - The parameters for the activate launcher event
   * @returns True if the event was tracked successfully
   */
  async activateLauncher(context: WebSocketContext, params: ActivateLauncherDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    const { sessionId } = params;
    return await this.eventTrackingService.trackEventByType(BizEvents.LAUNCHER_ACTIVATED, {
      sessionId,
      environment,
      clientContext,
    });
  }

  /**
   * Click button: a button block was pressed in any content type
   * @param context - The web socket context
   * @param params - The session, the step the button lives on, and the button
   * @returns True if the event was tracked successfully
   */
  async clickButton(context: WebSocketContext, params: ClickButtonDto): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext, bizUserId } = socketData;
    const { sessionId, stepId, buttonCvid, buttonText } = params;
    // The click is recorded against the session's user, so the session must
    // be this connection's own: a session id of another user is refused.
    const owner = await this.prisma.bizSession.findUnique({
      where: { id: sessionId },
      select: { bizUserId: true, environmentId: true },
    });
    if (!owner || owner.bizUserId !== bizUserId || owner.environmentId !== environment.id) {
      return false;
    }
    return await this.eventTrackingService.trackEventByType(BizEvents.BUTTON_CLICKED, {
      sessionId,
      environment,
      clientContext,
      stepId,
      button: { cvid: buttonCvid, text: buttonText },
    });
  }

  /**
   * Dismiss launcher
   * @param context - The web socket context
   * @param params - The parameters for the dismiss launcher event
   * @returns True if the launcher was dismissed successfully
   */
  async dismissLauncher(context: WebSocketContext, params: DismissLauncherDto): Promise<boolean> {
    const { server, socket } = context;
    const { sessionId, endReason } = params;
    const dismissLauncherContext: ContentCancelContext = {
      server,
      socket,
      sessionId,
      endReason,
      unsetCurrentSession: false,
      cancelOtherSessions: true,
    };
    // Use cancelContent which now supports all content types including LAUNCHER
    return await this.contentOrchestratorService.cancelContent(dismissLauncherContext);
  }

  /**
   * Track a tracker event
   * Tracker does not use BizSession — directly writes BizEvent with contentId/versionId.
   * @param context - The web socket context
   * @param params - The tracker event parameters (contentId, versionId)
   * @returns True if the event was tracked successfully
   */
  async trackTrackerEvent(
    context: WebSocketContext,
    params: TrackTrackerEventDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const {
      environment,
      externalUserId,
      clientContext,
      bizCompanyId,
      trackerSessions = [],
    } = socketData;

    // A report is only valid against the distributed snapshot: the tracker
    // session this server armed the socket with. The snapshot also supplies
    // the eventId — Version rows become editable again once fully unpublished,
    // so the live row cannot stand in for the definition the SDK evaluated.
    const distributed = trackerSessions.find(
      (session) =>
        session.content.id === params.contentId && session.version.id === params.versionId,
    );
    const eventId = distributed?.version.tracker?.eventId;
    if (!eventId) {
      this.logger.warn({
        message: 'Tracker event rejected: no distributed tracker session for report',
        contentId: params.contentId,
        versionId: params.versionId,
      });
      return false;
    }

    return await this.eventTrackingService.trackTrackerEvent({
      environment,
      externalUserId,
      clientContext,
      contentId: params.contentId,
      versionId: params.versionId,
      eventId,
      bizCompanyId,
    });
  }

  // ============================================================================
  // Resource Center Methods
  // ============================================================================

  /**
   * Open resource center (panel expanded)
   */
  async openResourceCenter(
    context: WebSocketContext,
    params: OpenResourceCenterDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.RESOURCE_CENTER_OPENED, {
      sessionId: params.sessionId,
      environment,
      clientContext,
    });
  }

  /**
   * Close resource center (panel collapsed)
   */
  async closeResourceCenter(
    context: WebSocketContext,
    params: CloseResourceCenterDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.RESOURCE_CENTER_CLOSED, {
      sessionId: params.sessionId,
      environment,
      clientContext,
    });
  }

  /**
   * Click resource center block
   */
  async clickResourceCenter(
    context: WebSocketContext,
    params: ClickResourceCenterDto,
  ): Promise<boolean> {
    const { socketData } = context;
    const { environment, clientContext } = socketData;
    return await this.eventTrackingService.trackEventByType(BizEvents.RESOURCE_CENTER_CLICKED, {
      sessionId: params.sessionId,
      environment,
      clientContext,
      blockId: params.blockId,
    });
  }

  /**
   * List resource center block content items (flows/checklists)
   * Returns content names and types for the given block
   */
  async listResourceCenterBlockContent(
    context: WebSocketContext,
    params: ListResourceCenterBlockContentDto,
  ): Promise<ResourceCenterBlockContentItem[]> {
    const { socketData } = context;
    const resourceCenterSession = socketData.resourceCenterSession;
    if (!resourceCenterSession) {
      this.logger.warn('No resource center session found');
      return [];
    }

    const resourceCenterData = resourceCenterSession.version?.resourceCenter;
    if (!resourceCenterData) {
      return [];
    }

    let block: ResourceCenterBlock | undefined;
    for (const tab of resourceCenterData.tabs) {
      block = tab.blocks.find(
        (b) => b.id === params.blockId && b.type === ResourceCenterBlockType.CONTENT_LIST,
      );
      if (block) break;
    }
    if (!block || block.type !== ResourceCenterBlockType.CONTENT_LIST) {
      return [];
    }

    const contentItems = block.contentItems;
    if (!contentItems || contentItems.length === 0) {
      return [];
    }

    const contentIds = contentItems.map((item) => item.contentId);
    const environmentId = socketData.environment.id;

    // Query contents that are published in the current environment
    const publishedContents = await this.prisma.contentOnEnvironment.findMany({
      where: {
        contentId: { in: contentIds },
        environmentId,
        published: true,
      },
      select: {
        contentId: true,
        content: { select: { id: true, name: true, type: true, deleted: true } },
      },
    });

    const contentNameMap = new Map(
      publishedContents
        .filter((c) => !c.content.deleted)
        .map((c) => [c.contentId, c.content.name || '']),
    );

    return contentItems
      .filter((item) => contentNameMap.has(item.contentId))
      .map((item) => ({
        contentId: item.contentId,
        contentType: item.contentType,
        name: contentNameMap.get(item.contentId) || '',
        ...(item.iconSource && { iconSource: item.iconSource }),
        ...(item.iconType && { iconType: item.iconType }),
        ...(item.iconUrl && { iconUrl: item.iconUrl }),
        ...(item.navigateUrl && { navigateUrl: item.navigateUrl }),
        ...(item.navigateOpenType && { navigateOpenType: item.navigateOpenType }),
      }));
  }

  // ============================================================================
  // Condition Management Methods
  // ============================================================================

  /**
   * Toggle the isActive status of a specific socket condition by condition ID
   * Handles timing issues by creating the condition if it doesn't exist yet
   * Now simplified as message queue ensures ordered execution
   * @param context - The web socket context
   * @param clientCondition - The client condition
   * @returns True if the condition was toggled successfully
   */
  async toggleClientCondition(
    context: WebSocketContext,
    clientCondition: ClientCondition,
  ): Promise<boolean> {
    const { socket, socketData } = context;

    const existingConditions = socketData.clientConditions || [];
    const conditionExists = existingConditions.some(
      (c) => c.conditionId === clientCondition.conditionId,
    );

    // Only update if condition exists, don't add new ones
    if (!conditionExists) {
      return false;
    }

    // Update existing condition
    const updatedConditions = existingConditions.map((c) =>
      c.conditionId === clientCondition.conditionId ? clientCondition : c,
    );

    return await this.updateSocketData(socket, {
      clientConditions: updatedConditions,
    });
  }

  /**
   * Fire condition wait timer
   * @param context - The web socket context
   * @param fireConditionWaitTimerDto - The DTO containing the version ID
   * @returns True if the wait timer was fired successfully
   */
  async fireConditionWaitTimer(
    context: WebSocketContext,
    fireConditionWaitTimerDto: FireConditionWaitTimerDto,
  ): Promise<boolean> {
    const { socket, socketData } = context;

    const { versionId } = fireConditionWaitTimerDto;
    const { waitTimers = [] } = socketData;

    // Check if condition exists
    const targetCondition = waitTimers.find((c) => c.versionId === versionId);
    if (!targetCondition) {
      return false;
    }

    // Update the condition
    const updatedCondition = {
      ...targetCondition,
      activated: true,
    };

    // Update socket data
    return await this.updateSocketData(socket, {
      waitTimers: waitTimers.map((condition) =>
        condition.versionId === versionId ? updatedCondition : condition,
      ),
    });
  }

  // ============================================================================
  // Session Initialization Methods
  // ============================================================================

  /**
   * Initialize content session
   * @param socketData - The socket client data
   * @param sessionId - The session ID
   * @returns The content session or null
   */
  async initializeSessionById(
    socketData: SocketData,
    sessionId: string,
  ): Promise<CustomContentSession | null> {
    return await this.contentOrchestratorService.initializeSessionById(socketData, sessionId);
  }

  /**
   * Initialize launcher sessions by content IDs
   * @param socketData - The socket client data
   * @param launcherIds - Array of launcher content IDs
   * @returns Array of initialized sessions
   */
  async initializeLauncherSessions(
    socketData: SocketData,
    launcherIds: string[],
  ): Promise<CustomContentSession[]> {
    const launcherSessions: CustomContentSession[] = [];
    for (const launcherId of launcherIds) {
      const launcherSession = await this.contentOrchestratorService.initializeSessionByContentId(
        socketData,
        launcherId,
        ContentDataType.LAUNCHER,
      );
      if (launcherSession) {
        launcherSessions.push(launcherSession);
      }
    }
    return launcherSessions;
  }

  /**
   * Initialize embed sessions from the handshake's embed content ids
   * @param socketData - The socket data
   * @param embedIds - Array of embed content IDs
   * @returns Array of initialized sessions
   */
  async initializeEmbedSessions(
    socketData: SocketData,
    embedIds: string[],
  ): Promise<CustomContentSession[]> {
    const embedSessions: CustomContentSession[] = [];
    for (const embedId of embedIds) {
      const embedSession = await this.contentOrchestratorService.initializeSessionByContentId(
        socketData,
        embedId,
        ContentDataType.EMBED,
      );
      if (embedSession) {
        embedSessions.push(embedSession);
      }
    }
    return embedSessions;
  }

  /**
   * Applies a room-sync job to one of the user's other connections: what the
   * connection that sent a message did for itself, repeated here for this one
   * (see RoomSyncService).
   */
  async runRoomSyncJob(server: Server, socket: Socket, job: RoomSyncJob): Promise<boolean> {
    return await this.contentOrchestratorService.runRoomSyncJob(server, socket, job);
  }

  /**
   * Cancel all active content sessions for a specific content when it's unpublished
   * @param server - The WebSocket server instance
   * @param contentId - The content ID to cancel sessions for
   * @param environmentId - The environment ID
   * @returns Promise<void>
   */
  async cancelAllContentSessions(
    server: Server,
    contentId: string,
    environmentId: string,
  ): Promise<void> {
    try {
      // Find all active sessions (state = 0) for this content
      const activeSessions = await this.prisma.bizSession.findMany({
        where: {
          contentId,
          environmentId,
          state: 0, // Active sessions
          deleted: false,
        },
        include: {
          bizUser: {
            select: {
              externalId: true,
            },
          },
        },
      });

      if (activeSessions.length === 0) {
        this.logger.debug(
          `No active sessions found for content ${contentId} in environment ${environmentId}`,
        );
        return;
      }

      // Collect all cancel contexts first
      const cancelContexts: ContentCancelContext[] = [];

      for (const session of activeSessions) {
        const { id: sessionId, bizUser } = session;

        if (!bizUser?.externalId) {
          continue;
        }

        // Build user room ID to find the socket
        const userRoomId = buildExternalUserRoomId(environmentId, bizUser.externalId);
        const sockets = await server.in(userRoomId).fetchSockets();

        if (sockets.length === 0) {
          continue;
        }

        // Cancel the session on all sockets in the user room
        const socket = sockets[0] as unknown as Socket;

        cancelContexts.push({
          server,
          socket,
          sessionId,
          cancelOtherSessions: true,
          unsetCurrentSession: true,
          endReason: contentEndReason.UNPUBLISHED_CONTENT,
        });
      }

      // Cancel all sessions
      await Promise.allSettled(
        cancelContexts.map((cancelContext) => {
          return this.contentOrchestratorService.cancelContent(cancelContext).catch((error) => {
            this.logger.error(
              `Failed to cancel session ${cancelContext.sessionId} for socket ${cancelContext.socket.id}: ${error.message}`,
            );
          });
        }),
      );

      this.logger.log(
        `Canceled all active sessions for content ${contentId} in environment ${environmentId}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to cancel all content sessions for content ${contentId}: ${(error as Error).message}`,
      );
    }
  }

  // ============================================================================
  // Announcement Methods
  // ============================================================================

  /**
   * List the announcements visible to the current user, newest first.
   *
   * The feed is a single server-capped page (AnnouncementService.SCAN_LIMIT) —
   * the contract carries no pagination. Each candidate is gated by its "Only
   * show if..." targeting rules (config.autoStartRules) using the same
   * DB-backed evaluation as resource-center block visibility — a targeted
   * announcement is never leaked to users who don't match.
   */
  async listAnnouncements(context: WebSocketContext): Promise<ListAnnouncementsResult> {
    const { socketData } = context;

    const bizUser = await this.findBizUser(socketData);
    if (!bizUser) {
      return { announcements: [] };
    }

    // Newest N candidates that pass the user's "Only show if..." targeting
    // (findVisibleAnnouncements defaults to AnnouncementService.SCAN_LIMIT).
    const visibleItems = await this.announcementService.findVisibleAnnouncements(
      socketData.environment,
      bizUser,
      socketData.externalCompanyId,
    );

    // Seen status and the intro-content attributes are independent (different
    // tables), so resolve them in parallel to save a round-trip on feed open.
    // Attributes: the feed's intro content isn't part of the RC session, so the
    // widget has no values for it otherwise.
    const contentIds = visibleItems.map((item) => item.contentId);
    const [seenSet, attributes] = await Promise.all([
      this.announcementService.getSeenAnnouncementIds(bizUser.id, contentIds),
      this.announcementService.resolveContentAttributes(
        visibleItems.map(
          (item) => (item.publishedVersion.data as AnnouncementData | null)?.introContent,
        ),
        socketData.environment,
        socketData.externalUserId,
        socketData.externalCompanyId,
      ),
    ]);

    const announcements: AnnouncementListItem[] = visibleItems.map((item) => ({
      ...this.announcementService.buildItemBase(item.content, item.publishedVersion),
      seen: seenSet.has(item.contentId),
    }));

    return { announcements, attributes };
  }

  /**
   * Get a single announcement with full detail content.
   */
  async getAnnouncement(
    context: WebSocketContext,
    params: GetAnnouncementDto,
  ): Promise<AnnouncementDetail | null> {
    const { socketData } = context;
    const bizUser = await this.findBizUser(socketData);

    // Same candidate query + "Only show if..." targeting gate the feed uses, so
    // a direct by-id fetch can't expose an announcement the feed would hide.
    const visible = await this.announcementService.findVisibleAnnouncementById(
      params.contentId,
      socketData.environment,
      bizUser,
      socketData.externalCompanyId,
    );
    if (!visible) {
      return null;
    }

    const data = (visible.publishedVersion.data ?? {}) as unknown as AnnouncementData;

    // Resolve the attributes referenced in the intro + detail content — the
    // announcement isn't part of the RC session, so the widget can't otherwise
    // interpolate them.
    const attributes = await this.announcementService.resolveContentAttributes(
      [data.introContent, data.detailContent],
      socketData.environment,
      socketData.externalUserId,
      socketData.externalCompanyId,
    );

    return {
      ...this.announcementService.buildItemBase(visible.content, visible.publishedVersion),
      moreContent: data.enableReadMore ? (data.detailContent ?? null) : null,
      attributes,
    };
  }

  /**
   * Mark the given announcements as seen — one batch per feed open. The seen
   * state lands in the BizAnnouncementSeen read-state table; the idempotent
   * insert (unique (bizUserId, contentId) key) makes concurrent marks — a feed
   * refetch, a second tab — safe without locking, and only the ids that were
   * newly inserted get an ANNOUNCEMENT_SEEN analytics event, so views are never
   * double-counted.
   */
  async markAnnouncementsSeen(
    context: WebSocketContext,
    params: MarkAnnouncementsSeenDto,
  ): Promise<boolean> {
    const { socketData } = context;

    try {
      const { environment, externalUserId, clientContext, bizCompanyId } = socketData;

      // The feed never returns more than SCAN_LIMIT rows, so a legit client
      // never sends more; cap here so a hostile payload can't inflate the
      // candidate query.
      const contentIds = (params.items ?? [])
        .slice(0, AnnouncementService.SCAN_LIMIT)
        .map((item) => item.contentId);
      if (contentIds.length === 0) {
        return true;
      }

      const bizUser = await this.findBizUser(socketData);
      if (!bizUser) {
        return false;
      }

      // Returns first-seen announcements with their authoritative published
      // versionId. Gated only by the candidate gate (a published announcement in
      // this env) — NOT by mark-time targeting: a dismiss must persist even after
      // the user's attributes drift out of the rule (see markAnnouncementsSeen).
      const firstSeen = await this.announcementService.markAnnouncementsSeen(
        environment,
        bizUser,
        contentIds,
      );
      if (firstSeen.length === 0) {
        return true;
      }

      // The surface that marked them, recorded on the analytics event.
      // Whitelisted rather than passed through, so a client can't invent
      // arbitrary source values.
      const source: AnnouncementSeenSource = ANNOUNCEMENT_SEEN_SOURCES.includes(
        params.source as AnnouncementSeenSource,
      )
        ? (params.source as AnnouncementSeenSource)
        : 'resource_center';

      // Fire the analytics trail only for first-seen announcements, with the
      // server-derived versionId (never the client's).
      await Promise.all(
        firstSeen.map(({ contentId, versionId }) =>
          this.eventTrackingService.trackDirectContentEvent({
            environment,
            externalUserId,
            clientContext,
            contentId,
            versionId,
            eventCodeName: BizEvents.ANNOUNCEMENT_SEEN,
            buildEventData: (content, version) =>
              buildAnnouncementSeenEventData(content, version, source),
            bizCompanyId,
          }),
        ),
      );
      return true;
    } catch (error) {
      this.logger.error(`Failed to mark announcements seen: ${(error as Error).message}`);
      return false;
    }
  }

  // ============================================================================
  // Announcement Helper Methods
  // ============================================================================

  private async findBizUser(socketData: SocketData): Promise<BizUser | null> {
    // Single shared, request-memoized lookup — so the feed's bizUser and the
    // attribute-resolution one coalesce into one query per request.
    return this.contentDataService.findBizUser(socketData.environment, socketData.externalUserId);
  }
}
