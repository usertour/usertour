import { Injectable, Logger } from '@nestjs/common';
import type { Integration } from '@prisma/client';
import { PrismaService } from 'nestjs-prisma';
import type { SyncInboundField, SyncRemoteObject } from '@usertour/types';
import { RedisService } from '@/modules/common/services/redis.service';
import { ProviderConnectionService, GrantRevokedError } from './provider-connection.service';
import { hubspotObjectTypeFor, matchRemotePropertyFor } from './object-mapping.types';
import { ObjectSyncService, type MappingWithIntegration } from './object-sync.service';
import { batchReadHubspotObjects } from './hubspot-crm-api';
import { HubspotRateLimitError } from './hubspot-errors';
import {
  createJournalSubscription,
  deleteJournalSubscription,
  deletePortalJournalSubscriptions,
  fetchJournalPage,
  HUBSPOT_OBJECT_TYPE_IDS,
  type HubspotJournalEvent,
  type HubspotJournalSubscription,
  journalLatest,
  journalNext,
  listJournalSubscriptions,
} from './hubspot-journal-api';

const PROVIDER = 'hubspot';
const OFFSET_KEY = 'hubspot:journal:offset';
/** Held while a poll runs: the journal has one cursor, so it has one reader at a time. */
export const HUBSPOT_JOURNAL_POLL_LOCK_KEY = 'hubspot:journal:poll';
/** Longer than any poll (page cap × page work); a crashed holder frees the journal after this. */
const POLL_LOCK_TTL_SECONDS = 120;
/** Redis TTL for the stored offset — the journal itself keeps 3 days. */
const OFFSET_TTL_SECONDS = 3 * 24 * 60 * 60;
/** Pages drained per poll; the rest waits for the next tick. */
const MAX_PAGES_PER_POLL = 20;
const SUBSCRIBED_ACTIONS = ['CREATE', 'UPDATE', 'MERGE'];

const OBJECT_TYPE_FOR_ID: Record<string, SyncRemoteObject> = {
  [HUBSPOT_OBJECT_TYPE_IDS.contact]: 'contact',
  [HUBSPOT_OBJECT_TYPE_IDS.company]: 'company',
};

/**
 * Inbound incremental sync over the provider's change journal (ADR 0013 §7).
 * Subscriptions are kept in step with the mappings (one per account and
 * object type, filtered to the union of match and inbound fields); a poller
 * drains the app-wide journal from the last stored offset and applies each
 * touched record through the same pairing path a full-sync page uses. Pull
 * model: no public inbound URL, so self-hosted instances on private networks
 * sync incrementally too.
 */
@Injectable()
export class HubspotJournalService {
  private readonly logger = new Logger(HubspotJournalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly connections: ProviderConnectionService,
    private readonly sync: ObjectSyncService,
  ) {}

  // ---------------------------------------------------------------------------
  // Subscriptions
  // ---------------------------------------------------------------------------

  /** Reconcile the account's subscriptions with its enabled mappings. Best-effort for callers. */
  async syncSubscriptions(integrationId: string): Promise<void> {
    const integration = await this.prisma.integration.findUnique({
      where: { id: integrationId },
      include: { objectMappings: { where: { enabled: true } } },
    });
    if (!integration || !this.holdsPortal(integration)) {
      return;
    }
    const portalId = Number(integration.remoteAccountId);
    const wanted = new Map<string, string[]>();
    for (const mapping of integration.objectMappings) {
      const objectTypeId = HUBSPOT_OBJECT_TYPE_IDS[mapping.remoteObject as SyncRemoteObject];
      const matchField = matchRemotePropertyFor(mapping);
      const fields = new Set(wanted.get(objectTypeId) ?? []);
      if (matchField) {
        fields.add(matchField);
      }
      for (const field of mapping.inboundFields as unknown as SyncInboundField[]) {
        fields.add(field.remote);
      }
      wanted.set(objectTypeId, Array.from(fields).sort());
    }

    const token = await this.connections.getAppAccessToken(PROVIDER);
    const existing = (await listJournalSubscriptions(token)).filter(
      (subscription) => subscription.portalId === portalId,
    );
    const stored: Record<string, number> = {};
    for (const [objectTypeId, properties] of wanted) {
      const current = existing.find((subscription) => subscription.objectTypeId === objectTypeId);
      if (current && this.sameSubscription(current, properties)) {
        stored[objectTypeId] = current.id;
        continue;
      }
      if (current) {
        await deleteJournalSubscription(token, current.id);
      }
      const created = await createJournalSubscription(token, {
        portalId,
        objectTypeId,
        actions: SUBSCRIBED_ACTIONS,
        properties,
      });
      stored[objectTypeId] = created.id;
    }
    // Object types no longer mapped lose their subscription.
    for (const subscription of existing) {
      if (!wanted.has(subscription.objectTypeId)) {
        await deleteJournalSubscription(token, subscription.id);
      }
    }
    await this.rememberSubscriptions(integration, stored);
  }

  /** Drop every subscription for the account (disconnect). Best-effort for callers. */
  async removeSubscriptions(integrationId: string): Promise<void> {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration || !this.holdsPortal(integration)) {
      return;
    }
    const token = await this.connections.getAppAccessToken(PROVIDER);
    await deletePortalJournalSubscriptions(token, Number(integration.remoteAccountId));
    await this.rememberSubscriptions(integration, {});
  }

  /** Drop every subscription of a portal we no longer serve (the account a reconnect replaced). */
  async removePortalSubscriptions(portalId: string): Promise<void> {
    const holder = await this.prisma.integration.findFirst({
      where: { provider: PROVIDER, remoteAccountId: portalId, oauthCredentials: { not: null } },
      select: { id: true },
    });
    if (holder) {
      // Another environment connected this portal meanwhile; the subscriptions are theirs.
      return;
    }
    const token = await this.connections.getAppAccessToken(PROVIDER);
    await deletePortalJournalSubscriptions(token, Number(portalId));
  }

  /**
   * A portal's subscriptions belong to the integration that holds its grant.
   * A disconnected row keeps its account id for bookkeeping, and another
   * environment may hold that portal by now — so no grant, no touching.
   */
  private holdsPortal(
    integration: Pick<Integration, 'provider' | 'remoteAccountId' | 'oauthCredentials'>,
  ): boolean {
    return (
      integration.provider === PROVIDER &&
      !!integration.remoteAccountId &&
      !!integration.oauthCredentials
    );
  }

  private sameSubscription(
    subscription: HubspotJournalSubscription,
    properties: string[],
  ): boolean {
    const have = [...subscription.properties].sort();
    return (
      have.length === properties.length &&
      have.every((name, index) => name === properties[index]) &&
      SUBSCRIBED_ACTIONS.every((action) => subscription.actions.includes(action))
    );
  }

  private async rememberSubscriptions(
    integration: Pick<Integration, 'id' | 'remoteAccountId'>,
    subscriptions: Record<string, number>,
  ): Promise<void> {
    await this.connections.patchRemoteState(
      integration.id,
      integration.remoteAccountId,
      'journal',
      { subscriptions },
      'replace',
    );
  }

  // ---------------------------------------------------------------------------
  // Polling
  // ---------------------------------------------------------------------------

  /**
   * Drain new journal pages since the stored offset. With no stored offset the
   * poller starts at the latest page (history is the full sync's job). Returns
   * the number of events applied.
   */
  async poll(): Promise<number> {
    if (!this.connections.isProviderConfigured(PROVIDER)) {
      return 0;
    }
    // The repeat schedule fires on a clock, not on completion: a poll that
    // outlives the interval would otherwise overlap the next one (possibly on
    // another instance), both reading the same cursor and the slower one
    // writing an older cursor back. Skip the tick instead.
    const lease = await this.redis.acquireLease(
      HUBSPOT_JOURNAL_POLL_LOCK_KEY,
      POLL_LOCK_TTL_SECONDS,
    );
    if (!lease) {
      return 0;
    }
    try {
      const token = await this.connections.getAppAccessToken(PROVIDER);
      let offset = await this.redis.get(OFFSET_KEY);
      let applied = 0;
      for (let pages = 0; pages < MAX_PAGES_PER_POLL; pages++) {
        // Each page renews the lease: a slow page must not let the lease lapse
        // and a second poller start on the same cursor.
        if (!(await lease.renew())) {
          this.logger.warn('HubSpot journal: lost the poll lease mid-poll; stopping this tick');
          break;
        }
        const ref = offset ? await journalNext(token, offset) : await journalLatest(token);
        if (!ref) {
          break;
        }
        const page = await fetchJournalPage(ref.url);
        const result = await this.applyEvents(page.journalEvents ?? []);
        applied += result.applied;
        if (result.throttled) {
          // The provider is rate limiting us: the events of this page are not
          // all applied, so the cursor stays put and the next tick re-reads
          // the page (applying a record twice is idempotent; skipping it is
          // not — the next full round is up to a day away).
          this.logger.warn(
            'HubSpot journal: provider rate limit; leaving the cursor for the next tick',
          );
          break;
        }
        offset = page.offset || ref.currentOffset;
        await this.redis.setex(OFFSET_KEY, OFFSET_TTL_SECONDS, offset);
      }
      return applied;
    } finally {
      await lease.release();
    }
  }

  /** Group events by account and object type, re-read the touched records, and pair/apply them. */
  private async applyEvents(
    events: HubspotJournalEvent[],
  ): Promise<{ applied: number; throttled: boolean }> {
    const buckets = new Map<
      string,
      { portalId: number; remoteObject: SyncRemoteObject; ids: Set<string> }
    >();
    for (const event of events) {
      const remoteObject = OBJECT_TYPE_FOR_ID[event.objectTypeId];
      if (!remoteObject || event.type !== 'crmObject') {
        continue;
      }
      const key = `${event.portalId}:${remoteObject}`;
      const bucket = buckets.get(key) ?? {
        portalId: event.portalId,
        remoteObject,
        ids: new Set<string>(),
      };
      bucket.ids.add(String(event.objectId));
      buckets.set(key, bucket);
    }
    if (buckets.size === 0) {
      return { applied: 0, throttled: false };
    }
    const portalIds = Array.from(
      new Set(Array.from(buckets.values()).map((b) => String(b.portalId))),
    );
    const integrations = await this.prisma.integration.findMany({
      where: {
        provider: PROVIDER,
        enabled: true,
        remoteAccountId: { in: portalIds },
        oauthCredentials: { not: null },
        environment: { project: { deletedAt: null } },
      },
      select: { id: true, environmentId: true, remoteAccountId: true },
    });
    let applied = 0;
    for (const integration of integrations) {
      if (!(await this.connections.isEntitled(integration.environmentId))) {
        continue;
      }
      const startedAt = new Date();
      let appliedHere = 0;
      const touched: string[] = [];
      try {
        for (const bucket of buckets.values()) {
          if (String(bucket.portalId) !== integration.remoteAccountId) {
            continue;
          }
          touched.push(...bucket.ids);
          const mappings = (
            await this.sync.activeMappingsFor(
              integration.environmentId,
              bucket.remoteObject === 'contact' ? 'user' : 'company',
            )
          ).filter((mapping) => mapping.integrationId === integration.id);
          for (const mapping of mappings) {
            appliedHere += await this.applyBucket(mapping, Array.from(bucket.ids));
          }
        }
      } catch (error) {
        if (error instanceof HubspotRateLimitError) {
          // Not this account's fault and not final: stop the tick here and
          // let the caller keep the cursor, rather than record a failure.
          return { applied, throttled: true };
        }
        // One account's failure must not hold the journal for every other
        // account (the cursor is global): record it and move on. A revoked
        // grant is definitive, so that account is switched off at once.
        if (error instanceof GrantRevokedError) {
          await this.connections.markGrantRevoked(integration.id);
        }
        await this.sync.recordJournalRun({
          integrationId: integration.id,
          startedAt,
          records: appliedHere,
          remoteIds: touched,
          error: (error as Error).message,
        });
        this.logger.warn(
          `HubSpot journal: integration ${integration.id} failed to apply changes: ${(error as Error).message}`,
        );
        continue;
      }
      if (appliedHere > 0) {
        await this.sync.recordJournalRun({
          integrationId: integration.id,
          startedAt,
          records: appliedHere,
          remoteIds: touched,
        });
      }
      applied += appliedHere;
    }
    return { applied, throttled: false };
  }

  private async applyBucket(mapping: MappingWithIntegration, ids: string[]): Promise<number> {
    const inbound = mapping.inboundFields as unknown as SyncInboundField[];
    const matchField = matchRemotePropertyFor(mapping);
    const properties = Array.from(new Set([matchField, ...inbound.map((field) => field.remote)]));
    const objectType = hubspotObjectTypeFor(mapping.remoteObject as SyncRemoteObject);
    const applied = await this.connections.withAccessToken(mapping.integrationId, async (token) => {
      let count = 0;
      for (let start = 0; start < ids.length; start += 100) {
        const remotes = await batchReadHubspotObjects(
          token,
          objectType,
          ids.slice(start, start + 100),
          properties,
        );
        const pairs = await this.sync.applyRecords(mapping, token, remotes);
        count += pairs.length;
      }
      return count;
    });
    this.logger.debug(
      `Journal: mapping ${mapping.id} applied ${applied}/${ids.length} changed records`,
    );
    return applied;
  }
}
