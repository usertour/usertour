import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { IntegrationObjectMapping } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from 'nestjs-prisma';
import { SYNC_ROUND_STALE_MS } from '@usertour/constants';
import type {
  SyncInboundField,
  SyncLocalObject,
  SyncOutboundField,
  SyncRemoteObject,
  IntegrationConfig,
} from '@usertour/types';
import { BizService } from '@/modules/biz/services/biz.service';
import { QUEUE_OBJECT_SYNC } from '../constants/integration-queues.constant';
import { FeatureRequiresLicenseError, ValidationError } from '@/modules/common/errors/errors';
import { DELIVERY_ATTEMPTS } from '@/modules/outbound/utils/delivery-backoff.util';
import { ProviderConnectionService } from './provider-connection.service';
import {
  attributeBizTypeFor,
  SYNC_REMOTE_GROUP,
  hubspotObjectTypeFor,
  remotePropertyDefinitionFor,
  matchRemotePropertyFor,
} from './object-mapping.types';
import { localToRemoteValue, remoteToLocalValue, remoteTypeForDataType } from './sync-values';
import type {
  SyncObjectUpdateEnvelope,
  IntegrationMessageEnvelope,
} from '../types/integrations.type';
import type { IntegrationSyncRunKind } from '../types/integration-sync-run-kind.type';
import type { IntegrationSyncRunStatus } from '../types/integration-sync-run-status.type';
import {
  batchUpdateHubspotObjects,
  ensureHubspotProperty,
  ensureHubspotPropertyGroup,
  type HubspotObject,
  listHubspotObjectsPage,
  searchHubspotObjectsByProperty,
  updateHubspotObject,
  hubspotErrorStatus,
} from './hubspot-crm-api';
import { type HubspotTimelineOccurrence, sendHubspotTimelineEvents } from './hubspot-timeline-api';
import { timelineEventTypeName, timelinePropertiesFor } from './sync-timeline';

/** One provider page of a full-sync round; the job enqueues its successor. */
export interface SyncPageJobData {
  mappingId: string;
  sessionId: string;
  page: number;
  after?: string;
}

export const SYNC_PAGE_JOB = 'page';

/** Pair one freshly created (or newly addressable) local record with the provider (ADR 0013 §5). */
/** GraphQL-facing projection of a sync run. */
export interface IntegrationSyncRunView {
  id: string;
  kind: IntegrationSyncRunKind;
  status: IntegrationSyncRunStatus;
  mappingId: string | null;
  remoteObject: SyncRemoteObject | null;
  localObject: SyncLocalObject | null;
  startedAt: Date;
  finishedAt: Date | null;
  records: number;
  matchedCount: number;
  unresolvedCount: number;
  error: string | null;
  remoteIds: string[] | null;
}

/** How many provider record ids a journal run keeps for "which records" — enough to trace, not a dump. */
const SYNC_RUN_REMOTE_IDS_CAP = 50;

export interface SyncBackfillJobData {
  mappingId: string;
  localId: string;
}

export const SYNC_BACKFILL_JOB = 'backfill';

/** A write-back whose target vanished between enqueue and delivery: settle, never retry. */
export class DeliverySkippedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'DeliverySkippedError';
  }
}

/** A round older than this with no completion is presumed dead and may be restarted. */
export const ROUND_STALE_MS = SYNC_ROUND_STALE_MS;
/** Scheduler cadence target for the recurring full sync (ADR 0013 §7). */
export const FULL_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface LocalRecord {
  id: string;
  externalId: string;
  data: Record<string, unknown>;
}

interface PairedRecord {
  remote: HubspotObject;
  local: LocalRecord;
}

export type MappingWithIntegration = IntegrationObjectMapping & {
  integration: {
    id: string;
    provider: string;
    enabled: boolean;
    environmentId: string;
    oauthCredentials: string | null;
    remoteAccountId: string | null;
    remoteState: Prisma.JsonValue;
    environment: { projectId: string };
  };
};

interface SyncRemoteStateShape {
  account?: { domain?: string };
  /** Provider properties already created for write-back, keyed by remote name. */
  properties?: Record<string, true>;
}

/**
 * Full-sync rounds (ADR 0013 §7): page the provider object, pair records
 * with local ones (link, never create), apply provider-owned fields inward
 * with the provider as write origin, and batch the write-back fields
 * outward. One round per mapping at a time; pages chain through the queue so
 * a rate-limited page backs off without holding a worker.
 */
@Injectable()
export class ObjectSyncService {
  private readonly logger = new Logger(ObjectSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ProviderConnectionService,
    private readonly biz: BizService,
    @InjectQueue(QUEUE_OBJECT_SYNC) private readonly queue: Queue,
  ) {}

  // ---------------------------------------------------------------------------
  // Round lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Claim a round and enqueue its first page. `manual` callers get errors
   * (dashboard feedback); the scheduler and save hooks get a quiet no-op when
   * the mapping cannot sync right now.
   */
  async startFullSync(
    mappingId: string,
    options: { manual: boolean; integrationId?: string },
  ): Promise<IntegrationObjectMapping> {
    const mapping = await this.loadMapping(mappingId);
    if (!mapping || (options.integrationId && mapping.integrationId !== options.integrationId)) {
      throw new ValidationError('Mapping not found.');
    }
    const refuse = (message: string) => {
      if (options.manual) {
        throw new ValidationError(message);
      }
      return mapping;
    };
    if (!mapping.enabled) {
      return refuse('Enable the mapping before syncing.');
    }
    if (!mapping.integration.oauthCredentials || !mapping.integration.enabled) {
      return refuse('Connect the integration before syncing.');
    }
    if (!(await this.connections.isEntitled(mapping.integration.environmentId))) {
      if (options.manual) {
        throw new FeatureRequiresLicenseError();
      }
      return mapping;
    }
    const now = new Date();
    const staleBefore = new Date(now.getTime() - ROUND_STALE_MS);
    const sessionId = randomUUID();
    // Conditional claim: a live round (stamp younger than the stale window)
    // keeps its session; a dead one is taken over.
    const claimed = await this.prisma.integrationObjectMapping.updateMany({
      where: {
        id: mappingId,
        OR: [{ fullSyncStartedAt: null }, { fullSyncStartedAt: { lt: staleBefore } }],
      },
      data: {
        fullSyncSessionId: sessionId,
        fullSyncStartedAt: now,
        matchedCount: 0,
        unresolvedCount: 0,
      },
    });
    if (claimed.count === 0) {
      return refuse('A full sync is already in progress.');
    }
    // A taken-over stale round leaves its run behind; close it so the
    // activity list does not show two rounds running.
    await this.prisma.integrationSyncRun.updateMany({
      where: { mappingId, kind: 'full', status: 'running' },
      data: { status: 'failed', finishedAt: now, error: 'Superseded by a new round' },
    });
    await this.prisma.integrationSyncRun.create({
      data: {
        integrationId: mapping.integrationId,
        mappingId,
        kind: 'full',
        status: 'running',
        sessionId,
        startedAt: now,
      },
    });
    await this.enqueuePage({ mappingId, sessionId, page: 1 });
    return await this.prisma.integrationObjectMapping.findUniqueOrThrow({
      where: { id: mappingId },
    });
  }

  /** A page job failed and is waiting to retry: the round is alive, keep its heartbeat fresh. */
  async touchRound(data: SyncPageJobData): Promise<void> {
    await this.prisma.integrationObjectMapping.updateMany({
      where: { id: data.mappingId, fullSyncSessionId: data.sessionId },
      data: { fullSyncStartedAt: new Date() },
    });
  }

  /** Release a round whose page job exhausted its attempts, so a later start is not blocked for the stale window. */
  async abandonRound(data: SyncPageJobData, reason?: string): Promise<void> {
    await this.prisma.integrationObjectMapping.updateMany({
      where: { id: data.mappingId, fullSyncSessionId: data.sessionId },
      data: { fullSyncStartedAt: null },
    });
    await this.prisma.integrationSyncRun.updateMany({
      where: { sessionId: data.sessionId, kind: 'full', status: 'running' },
      data: { status: 'failed', finishedAt: new Date(), error: reason ?? null },
    });
    this.logger.warn(
      `Full sync abandoned: mapping ${data.mappingId} session ${data.sessionId} page ${data.page}`,
    );
  }

  private async enqueuePage(data: SyncPageJobData): Promise<void> {
    await this.queue.add(SYNC_PAGE_JOB, data, {
      jobId: `sync-${data.mappingId}-${data.sessionId}-${data.page}`,
      attempts: DELIVERY_ATTEMPTS,
      backoff: { type: 'custom' },
      removeOnComplete: true,
      removeOnFail: 1000,
    });
  }

  // ---------------------------------------------------------------------------
  // One page
  // ---------------------------------------------------------------------------

  async processPage(data: SyncPageJobData): Promise<void> {
    const mapping = await this.loadMapping(data.mappingId);
    if (!mapping || mapping.fullSyncSessionId !== data.sessionId) {
      return; // deleted (or its project), or superseded by a newer round
    }
    if (!mapping.enabled || !mapping.integration.enabled || !mapping.integration.oauthCredentials) {
      await this.abandonRound(data);
      return;
    }
    const remoteObject = mapping.remoteObject as SyncRemoteObject;
    const localObject = mapping.localObject as SyncLocalObject;
    const inbound = mapping.inboundFields as unknown as SyncInboundField[];
    const matchField = matchRemotePropertyFor(mapping);
    const properties = Array.from(new Set([matchField, ...inbound.map((field) => field.remote)]));
    const objectType = hubspotObjectTypeFor(remoteObject);
    const { page, pairs } = await this.connections.withAccessToken(
      mapping.integrationId,
      async (token) => {
        const page = await listHubspotObjectsPage(token, objectType, {
          properties,
          after: data.after,
        });
        const pairs = await this.applyRecords(mapping, token, page.results);
        return { page, pairs };
      },
    );
    const { environmentId } = mapping.integration;

    const counts = {
      matchedCount: { increment: pairs.length },
      unresolvedCount: { increment: page.results.length - pairs.length },
    };
    // Every page refreshes the round's heartbeat; a round is only presumed
    // dead when it has been silent for longer than any wait a job can take.
    await this.prisma.integrationObjectMapping.updateMany({
      where: { id: mapping.id, fullSyncSessionId: data.sessionId },
      data: { ...counts, fullSyncStartedAt: new Date() },
    });
    await this.prisma.integrationSyncRun.updateMany({
      where: { sessionId: data.sessionId, kind: 'full' },
      data: { ...counts, records: { increment: page.results.length } },
    });

    const after = page.paging?.next?.after;
    if (after) {
      await this.enqueuePage({ ...data, page: data.page + 1, after });
      return;
    }
    const finishedAt = new Date();
    await this.prisma.integrationObjectMapping.updateMany({
      where: { id: mapping.id, fullSyncSessionId: data.sessionId },
      data: { fullSyncStartedAt: null, lastFullSyncAt: finishedAt },
    });
    await this.prisma.integrationSyncRun.updateMany({
      where: { sessionId: data.sessionId, kind: 'full', status: 'running' },
      data: { status: 'succeeded', finishedAt },
    });
    this.logger.log(
      `Full sync complete: mapping ${mapping.id} (${remoteObject} ↔ ${localObject}), ${data.page} page(s), env ${environmentId}`,
    );
  }

  /**
   * Write one tracked event to the provider's record timelines (ADR 0013
   * §8): the linked contact always, the linked company when the event
   * carries one and a company mapping exists — one atomic batch. The
   * selection is re-read at delivery, so deselecting an event stops queued
   * deliveries too; an unlinked user is not an error, just nothing to write to.
   */
  async deliverTimelineEvent(
    integrationId: string,
    envelope: IntegrationMessageEnvelope,
  ): Promise<{ status: number; body: string }> {
    const integration = await this.prisma.integration.findUnique({
      where: { id: integrationId },
      select: {
        id: true,
        environmentId: true,
        enabled: true,
        oauthCredentials: true,
        config: true,
      },
    });
    if (!integration || !integration.enabled || !integration.oauthCredentials) {
      throw new DeliverySkippedError('Integration is no longer connected');
    }
    const events = (integration.config as IntegrationConfig | null)?.events;
    const { event } = envelope.data;
    if (!events?.enabled || !events.codeNames.includes(event.codeName)) {
      throw new DeliverySkippedError('Event is no longer selected for the timeline');
    }
    const contactId = await this.linkedRemoteId(
      integration.id,
      integration.environmentId,
      'user',
      event.userId,
    );
    if (!contactId) {
      throw new DeliverySkippedError('User is not linked to a provider record');
    }
    const properties = timelinePropertiesFor(event.codeName, event.attributes, event.userId);
    const inputs: HubspotTimelineOccurrence[] = [
      {
        eventTypeName: timelineEventTypeName(event.codeName, 'contact'),
        objectId: contactId,
        id: envelope.id,
        timestamp: envelope.createdAt,
        properties,
      },
    ];
    if (event.companyId) {
      const companyId = await this.linkedRemoteId(
        integration.id,
        integration.environmentId,
        'company',
        event.companyId,
      );
      if (companyId) {
        inputs.push({
          eventTypeName: timelineEventTypeName(event.codeName, 'company'),
          objectId: companyId,
          id: `${envelope.id}-company`,
          timestamp: envelope.createdAt,
          properties,
        });
      }
    }
    try {
      return await this.connections.withAccessToken(integration.id, (token) =>
        sendHubspotTimelineEvents(token, inputs),
      );
    } catch (error) {
      if (hubspotErrorStatus(error) === 409) {
        // The occurrence ids are already on the timeline: a retry after a
        // delivery whose response was lost. Done, not failed.
        return { status: 409, body: 'Occurrences already recorded' };
      }
      throw error;
    }
  }

  /** The provider record id linked to a local record, through this integration's mapping for the object. */
  private async linkedRemoteId(
    integrationId: string,
    environmentId: string,
    localObject: SyncLocalObject,
    externalId: string,
  ): Promise<string | null> {
    const mapping = (await this.activeMappingsFor(environmentId, localObject)).find(
      (candidate) => candidate.integrationId === integrationId,
    );
    if (!mapping) {
      return null;
    }
    const select = { id: true };
    const local =
      localObject === 'user'
        ? await this.prisma.bizUser.findFirst({
            where: { environmentId, externalId, deleted: false },
            select,
          })
        : await this.prisma.bizCompany.findFirst({
            where: { environmentId, externalId, deleted: false },
            select,
          });
    if (!local) {
      return null;
    }
    const link = await this.prisma.integrationObjectLink.findUnique({
      where: { mappingId_localId: { mappingId: mapping.id, localId: local.id } },
    });
    return link?.remoteId ?? null;
  }

  /** The integration's recent runs, newest first (ADR 0013 §11: the sync activity card). */
  async listRuns(integrationId: string, limit = 50): Promise<IntegrationSyncRunView[]> {
    const runs = await this.prisma.integrationSyncRun.findMany({
      where: { integrationId },
      orderBy: { startedAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
      include: { mapping: { select: { remoteObject: true, localObject: true } } },
    });
    // The columns are Strings; the sync services are their only writers and
    // write the vocabulary, so the rows are read back as it.
    return runs.map((run) => ({
      id: run.id,
      kind: run.kind as IntegrationSyncRunKind,
      status: run.status as IntegrationSyncRunStatus,
      mappingId: run.mappingId,
      remoteObject: (run.mapping?.remoteObject as SyncRemoteObject | undefined) ?? null,
      localObject: (run.mapping?.localObject as SyncLocalObject | undefined) ?? null,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      records: run.records,
      matchedCount: run.matchedCount,
      unresolvedCount: run.unresolvedCount,
      error: run.error,
      remoteIds: Array.isArray(run.remoteIds) ? (run.remoteIds as string[]) : null,
    }));
  }

  /** Record one journal poll's outcome for an account; nothing is written for an idle poll. */
  async recordJournalRun(input: {
    integrationId: string;
    startedAt: Date;
    records: number;
    remoteIds: string[];
    error?: string;
  }): Promise<void> {
    await this.prisma.integrationSyncRun.create({
      data: {
        integrationId: input.integrationId,
        kind: 'journal',
        status: input.error ? 'failed' : 'succeeded',
        startedAt: input.startedAt,
        finishedAt: new Date(),
        records: input.records,
        remoteIds: input.remoteIds.slice(0, SYNC_RUN_REMOTE_IDS_CAP),
        error: input.error ?? null,
      },
    });
  }

  /** Pair a batch of provider records and apply both directions; returns the pairs made. */
  async applyRecords(
    mapping: MappingWithIntegration,
    token: string,
    remotes: HubspotObject[],
  ): Promise<PairedRecord[]> {
    const inbound = mapping.inboundFields as unknown as SyncInboundField[];
    const outbound = mapping.outboundFields as unknown as SyncOutboundField[];
    const matchField = matchRemotePropertyFor(mapping);
    const pairs = await this.pairRecords(mapping, remotes, matchField);
    if (pairs.length === 0) {
      return pairs;
    }
    await this.upsertLinks(mapping.id, pairs, mapping.matchStrategy);
    const attributeByCode = await this.mappingAttributes(mapping);
    if (inbound.length > 0) {
      await this.applyInbound(mapping, pairs, inbound, attributeByCode);
    }
    if (outbound.length > 0) {
      await this.applyOutbound(mapping, token, pairs, outbound, attributeByCode);
    }
    return pairs;
  }

  // ---------------------------------------------------------------------------
  // Incremental (ADR 0013 §5, §7)
  // ---------------------------------------------------------------------------

  /**
   * First-identify backfill: a local record that just appeared (or just
   * gained its match key) is looked up on the provider once and, if found,
   * paired and synced both ways — so a new user does not wait for the next
   * full round to carry its synced fields.
   */
  async backfillRecord(data: SyncBackfillJobData): Promise<void> {
    const mapping = await this.loadMapping(data.mappingId);
    if (
      !mapping ||
      !mapping.enabled ||
      !mapping.integration.enabled ||
      !mapping.integration.oauthCredentials
    ) {
      return;
    }
    const localObject = mapping.localObject as SyncLocalObject;
    const local = await this.loadLocal(localObject, data.localId);
    if (!local) {
      return;
    }
    const byEmail = mapping.matchStrategy === 'email';
    const rawKey = byEmail ? local.data.email : local.externalId;
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) {
      return;
    }
    const inbound = mapping.inboundFields as unknown as SyncInboundField[];
    const matchField = matchRemotePropertyFor(mapping);
    await this.connections.withAccessToken(mapping.integrationId, async (token) => {
      const remotes = await searchHubspotObjectsByProperty(
        token,
        hubspotObjectTypeFor(mapping.remoteObject as SyncRemoteObject),
        {
          propertyName: matchField,
          values: [byEmail ? key.toLowerCase() : key],
          properties: Array.from(new Set([matchField, ...inbound.map((field) => field.remote)])),
        },
      );
      await this.applyRecords(mapping, token, remotes);
    });
  }

  /** The write-back envelope data for a local record, or null when it has no link or nothing to send. */
  async buildWriteBack(
    mapping: MappingWithIntegration,
    localId: string,
  ): Promise<SyncObjectUpdateEnvelope['data'] | null> {
    const outbound = mapping.outboundFields as unknown as SyncOutboundField[];
    if (outbound.length === 0) {
      return null;
    }
    const link = await this.prisma.integrationObjectLink.findUnique({
      where: { mappingId_localId: { mappingId: mapping.id, localId } },
    });
    if (!link) {
      return null;
    }
    const local = await this.loadLocal(mapping.localObject as SyncLocalObject, localId);
    if (!local) {
      return null;
    }
    const attributeByCode = await this.mappingAttributes(mapping);
    const fields: Record<string, string> = {};
    for (const field of outbound) {
      const dataType = attributeByCode.get(field.local)?.dataType ?? 0;
      fields[field.remote] =
        localToRemoteValue(local.data[field.local], remoteTypeForDataType(dataType)) ?? '';
    }
    return {
      mappingId: mapping.id,
      localObject: mapping.localObject,
      localId,
      remoteObject: mapping.remoteObject,
      remoteId: link.remoteId,
      fields,
    };
  }

  /** Deliver one ledger write-back; the processor records the outcome. */
  async deliverWriteBack(
    envelope: SyncObjectUpdateEnvelope,
  ): Promise<{ status: number; body: string }> {
    const mapping = await this.loadMapping(envelope.data.mappingId);
    if (!mapping || !mapping.enabled) {
      throw new DeliverySkippedError('Mapping removed or disabled before delivery');
    }
    if (!mapping.integration.oauthCredentials) {
      throw new DeliverySkippedError('Integration disconnected before delivery');
    }
    const link = await this.prisma.integrationObjectLink.findUnique({
      where: { mappingId_localId: { mappingId: mapping.id, localId: envelope.data.localId } },
    });
    if (!link) {
      throw new DeliverySkippedError('Record is no longer linked to a provider record');
    }
    // The message names the fields; the values are read now. A message may
    // be delivered a day after it was queued (retry ladder) or after a newer
    // change to the same record — the record's current values must win.
    const fresh = await this.buildWriteBack(mapping, envelope.data.localId);
    if (!fresh) {
      throw new DeliverySkippedError('Record is no longer written back');
    }
    const outbound = (mapping.outboundFields as unknown as SyncOutboundField[]).filter(
      (field) => field.remote in envelope.data.fields,
    );
    const fields: Record<string, string> = {};
    for (const field of outbound) {
      fields[field.remote] = fresh.fields[field.remote] ?? '';
    }
    if (Object.keys(fields).length === 0) {
      throw new DeliverySkippedError('Fields are no longer written back');
    }
    const attributes = await this.mappingAttributes(mapping);
    return await this.connections.withAccessToken(mapping.integrationId, async (token) => {
      await this.ensureRemoteProperties(mapping, token, outbound, attributes);
      try {
        return await updateHubspotObject(
          token,
          hubspotObjectTypeFor(mapping.remoteObject as SyncRemoteObject),
          link.remoteId,
          fields,
        );
      } catch (error) {
        if (hubspotErrorStatus(error) === 404) {
          // The provider record is gone (deleted or merged away). Drop the link
          // so nothing writes to a dead id again; the next round re-pairs.
          await this.prisma.integrationObjectLink.deleteMany({ where: { id: link.id } });
          throw new DeliverySkippedError('Provider record no longer exists; link dropped');
        }
        throw error;
      }
    });
  }

  /** A page or backfill job hit a revoked grant: switch the integration off and let the round go. */
  async handleGrantRevoked(mappingId: string): Promise<void> {
    const mapping = await this.prisma.integrationObjectMapping.findUnique({
      where: { id: mappingId },
      select: { integrationId: true },
    });
    if (mapping) {
      await this.connections.markGrantRevoked(mapping.integrationId);
    }
  }

  /** Enabled mappings of an environment's connected, enabled sync integrations, for one local object type. */
  async activeMappingsFor(
    environmentId: string,
    localObject: SyncLocalObject,
  ): Promise<MappingWithIntegration[]> {
    return (await this.prisma.integrationObjectMapping.findMany({
      where: {
        enabled: true,
        localObject,
        integration: { environmentId, enabled: true, oauthCredentials: { not: null } },
      },
      include: {
        integration: {
          select: {
            id: true,
            provider: true,
            enabled: true,
            environmentId: true,
            oauthCredentials: true,
            remoteAccountId: true,
            remoteState: true,
            environment: { select: { projectId: true } },
          },
        },
      },
    })) as MappingWithIntegration[];
  }

  private async mappingAttributes(mapping: MappingWithIntegration) {
    const inbound = mapping.inboundFields as unknown as SyncInboundField[];
    const outbound = mapping.outboundFields as unknown as SyncOutboundField[];
    const codeNames = [
      ...inbound.map((field) => field.local),
      ...outbound.map((field) => field.local),
    ];
    if (codeNames.length === 0) {
      return new Map<string, { codeName: string; displayName: string; dataType: number }>();
    }
    const rows = await this.prisma.attribute.findMany({
      where: {
        projectId: mapping.integration.environment.projectId,
        bizType: attributeBizTypeFor(mapping.localObject as SyncLocalObject),
        codeName: { in: codeNames },
      },
    });
    return new Map(rows.map((row) => [row.codeName, row]));
  }

  private async loadLocal(
    localObject: SyncLocalObject,
    localId: string,
  ): Promise<LocalRecord | null> {
    const select = { id: true, externalId: true, data: true, deleted: true };
    const row =
      localObject === 'user'
        ? await this.prisma.bizUser.findUnique({ where: { id: localId }, select })
        : await this.prisma.bizCompany.findUnique({ where: { id: localId }, select });
    if (!row || row.deleted) {
      return null;
    }
    return {
      id: row.id,
      externalId: row.externalId,
      data: (row.data as Record<string, unknown>) ?? {},
    };
  }

  // ---------------------------------------------------------------------------
  // Pairing (ADR 0013 §5): link, never create
  // ---------------------------------------------------------------------------

  private async pairRecords(
    mapping: MappingWithIntegration,
    remotes: HubspotObject[],
    matchField: string,
  ): Promise<PairedRecord[]> {
    const byEmail = mapping.matchStrategy === 'email';
    const remoteByKey = new Map<string, HubspotObject>();
    for (const remote of remotes) {
      const raw = remote.properties[matchField];
      if (!raw) {
        continue;
      }
      const key = byEmail ? raw.trim().toLowerCase() : raw.trim();
      // Two remote records with the same key: the first one keeps the pairing.
      if (key && !remoteByKey.has(key)) {
        remoteByKey.set(key, remote);
      }
    }
    if (remoteByKey.size === 0) {
      return [];
    }
    const keys = Array.from(remoteByKey.keys());
    const locals = byEmail
      ? await this.findUsersByEmail(mapping.integration.environmentId, keys)
      : await this.findByExternalId(
          mapping.localObject as SyncLocalObject,
          mapping.integration.environmentId,
          keys,
        );
    const pairs: PairedRecord[] = [];
    const seenRemote = new Set<string>();
    for (const { key, local } of locals) {
      const remote = remoteByKey.get(key);
      if (remote && !seenRemote.has(remote.id)) {
        seenRemote.add(remote.id);
        pairs.push({ remote, local });
      }
    }
    return pairs;
  }

  /** Users by lowercased email attribute; the first-created user wins a duplicate email. */
  private async findUsersByEmail(
    environmentId: string,
    emails: string[],
  ): Promise<Array<{ key: string; local: LocalRecord }>> {
    const rows = await this.prisma.$queryRaw<
      Array<{ id: string; externalId: string; data: Record<string, unknown> | null; email: string }>
    >(Prisma.sql`
      SELECT "id", "externalId", "data", lower("data"->>'email') AS "email"
      FROM "BizUser"
      WHERE "environmentId" = ${environmentId}
        AND "deleted" = false
        AND lower("data"->>'email') IN (${Prisma.join(emails)})
      ORDER BY "createdAt" ASC
    `);
    const seen = new Set<string>();
    const result: Array<{ key: string; local: LocalRecord }> = [];
    for (const row of rows) {
      if (seen.has(row.email)) {
        continue;
      }
      seen.add(row.email);
      result.push({
        key: row.email,
        local: { id: row.id, externalId: row.externalId, data: row.data ?? {} },
      });
    }
    return result;
  }

  private async findByExternalId(
    localObject: SyncLocalObject,
    environmentId: string,
    externalIds: string[],
  ): Promise<Array<{ key: string; local: LocalRecord }>> {
    const where = { environmentId, deleted: false, externalId: { in: externalIds } };
    const select = { id: true, externalId: true, data: true };
    const rows =
      localObject === 'user'
        ? await this.prisma.bizUser.findMany({ where, select })
        : await this.prisma.bizCompany.findMany({ where, select });
    return rows.map((row) => ({
      key: row.externalId,
      local: {
        id: row.id,
        externalId: row.externalId,
        data: (row.data as Record<string, unknown>) ?? {},
      },
    }));
  }

  /** Links follow the current match: a remote record re-paired elsewhere moves its link. */
  private async upsertLinks(
    mappingId: string,
    pairs: PairedRecord[],
    matchedBy: string,
  ): Promise<void> {
    const now = new Date();
    for (const pair of pairs) {
      const write = () =>
        this.prisma.integrationObjectLink.upsert({
          where: { mappingId_localId: { mappingId, localId: pair.local.id } },
          create: {
            mappingId,
            localId: pair.local.id,
            remoteId: pair.remote.id,
            matchedBy,
            lastSyncedAt: now,
          },
          update: { remoteId: pair.remote.id, matchedBy, lastSyncedAt: now },
        });
      try {
        await write();
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2002') {
          throw error;
        }
        // The remote id is held by another local record: that pairing is stale.
        await this.prisma.integrationObjectLink.deleteMany({
          where: { mappingId, remoteId: pair.remote.id },
        });
        await write();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Field application
  // ---------------------------------------------------------------------------

  /** Inbound fields, written through the canonical attribute path with the provider as origin. */
  private async applyInbound(
    mapping: MappingWithIntegration,
    pairs: PairedRecord[],
    inbound: SyncInboundField[],
    attributeByCode: Map<string, { dataType: number }>,
  ): Promise<void> {
    const { provider, environmentId } = mapping.integration;
    const { projectId } = mapping.integration.environment;
    const isUser = mapping.localObject === 'user';
    // One collection scope for the page: writes commit individually, the
    // entity-change emit fires once afterwards, tagged with the provider.
    await this.biz.withEntityChangeEmit(
      environmentId,
      async () => {
        for (const pair of pairs) {
          const values: Record<string, unknown> = {};
          for (const field of inbound) {
            const dataType = attributeByCode.get(field.local)?.dataType;
            if (dataType === undefined) {
              continue; // definition vanished; the mapping save path recreates it
            }
            values[field.local] = remoteToLocalValue(
              pair.remote.properties[field.remote],
              dataType,
            );
          }
          // One write per record, each applied in a transaction of its own
          // under the entity row lock (ADR 0017 §4); a record that changes
          // nothing opens none.
          if (isUser) {
            await this.biz.upsertBizUser(environmentId, pair.local.externalId, values, {
              origin: provider,
            });
          } else {
            const plan = await this.biz.planBizCompanyUpsert(
              projectId,
              environmentId,
              pair.local.externalId,
              values,
              { origin: provider },
            );
            if (!plan.unchanged) {
              await this.prisma.$transaction((tx) => this.biz.applyBizCompanyUpsert(tx, plan));
            }
          }
        }
      },
      provider,
    );
  }

  /** Outbound fields, batched to the provider; write-back properties are created on first use. */
  private async applyOutbound(
    mapping: MappingWithIntegration,
    token: string,
    pairs: PairedRecord[],
    outbound: SyncOutboundField[],
    attributeByCode: Map<string, { codeName: string; displayName: string; dataType: number }>,
  ): Promise<void> {
    const objectType = hubspotObjectTypeFor(mapping.remoteObject as SyncRemoteObject);
    await this.ensureRemoteProperties(mapping, token, outbound, attributeByCode);
    const inputs = pairs.map((pair) => ({
      id: pair.remote.id,
      properties: Object.fromEntries(
        outbound.map((field) => {
          const dataType = attributeByCode.get(field.local)?.dataType ?? 0;
          // An empty string clears a HubSpot property; null is rejected by the API.
          return [
            field.remote,
            localToRemoteValue(pair.local.data[field.local], remoteTypeForDataType(dataType)) ?? '',
          ];
        }),
      ),
    }));
    await batchUpdateHubspotObjects(token, objectType, inputs);
  }

  /** Create the write-back group and properties once; remember them on the integration row. */
  async ensureRemoteProperties(
    mapping: MappingWithIntegration,
    token: string,
    outbound: SyncOutboundField[],
    attributeByCode: Map<string, { codeName: string; displayName: string; dataType: number }>,
  ): Promise<void> {
    const state = ((mapping.integration.remoteState as SyncRemoteStateShape | null) ??
      {}) as SyncRemoteStateShape;
    const known = state.properties ?? {};
    const missing = outbound.filter(
      (field) => !known[field.remote] && attributeByCode.has(field.local),
    );
    if (missing.length === 0) {
      return;
    }
    const objectType = hubspotObjectTypeFor(mapping.remoteObject as SyncRemoteObject);
    await ensureHubspotPropertyGroup(token, objectType, SYNC_REMOTE_GROUP);
    const created: Record<string, true> = {};
    for (const field of missing) {
      const attribute = attributeByCode.get(field.local) as {
        codeName: string;
        displayName: string;
        dataType: number;
      };
      await ensureHubspotProperty(
        token,
        objectType,
        remotePropertyDefinitionFor(mapping.localObject as SyncLocalObject, attribute),
      );
      created[field.remote] = true;
    }
    // Merge only what this job created, bound to the portal it created it
    // on: concurrent jobs and the journal's own bookkeeping never clobber
    // each other, and a reconnect to another account is never polluted.
    await this.connections.patchRemoteState(
      mapping.integrationId,
      mapping.integration.remoteAccountId,
      'properties',
      created,
      'merge',
    );
    const nextState: SyncRemoteStateShape = { ...state, properties: { ...known, ...created } };
    mapping.integration.remoteState = nextState as Prisma.JsonValue;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** A mapping of a deleted project reads as gone: nothing syncs for it any more. */
  private async loadMapping(mappingId: string): Promise<MappingWithIntegration | null> {
    return (await this.prisma.integrationObjectMapping.findFirst({
      where: { id: mappingId, integration: { environment: { project: { deletedAt: null } } } },
      include: {
        integration: {
          select: {
            id: true,
            provider: true,
            enabled: true,
            environmentId: true,
            oauthCredentials: true,
            remoteAccountId: true,
            remoteState: true,
            environment: { select: { projectId: true } },
          },
        },
      },
    })) as MappingWithIntegration | null;
  }
}
