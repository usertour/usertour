import {
  ClientCondition,
  ConditionWaitTimer,
  ContentDataType,
  CustomContentSession,
  TrackCondition,
} from '@usertour/types';
import { SocketData } from '@/modules/delivery/types/socket-data.type';
import { hasContentSessionChanges } from '@/modules/delivery/utils/content.util';
import { Socket } from 'socket.io';

// ============================================================================
// ID/Key Building Functions
// ============================================================================

/**
 * Get socket ID from socket object
 * Uses socket.id directly (Socket.IO Redis adapter guarantees global uniqueness)
 *
 * @param socket - The socket object
 * @returns The socket ID
 */
export const getSocketId = (socket: Socket): string => {
  return socket.id;
};

/**
 * Get token from socket object
 * Returns token stored in socket.data if available
 * @param socket - The socket object
 * @returns The token or undefined if not available
 */
export const getSocketToken = (socket: Socket): string | undefined => {
  return socket.data?.token as string | undefined;
};

/**
 * Build the socket lock key for distributed locking
 * Uses hash tag to ensure cluster compatibility
 * @param socket - The socket object
 * @returns The socket lock key
 */
export const buildSocketLockKey = (socket: Socket): string => {
  const socketId = getSocketId(socket);
  return `{${socketId}}:socket_lock`;
};

/**
 * Build a per-user, per-content session creation lock key.
 * Used to prevent duplicate sessions when the same user has multiple sockets
 * (e.g. two browser tabs) that both attempt to create a session simultaneously.
 * @param environmentId - The environment ID
 * @param externalUserId - The external user ID
 * @param contentId - The content ID
 * @returns The session creation lock key
 */
export const buildExternalUserRoomId = (environmentId: string, externalUserId: string): string => {
  return `user:${environmentId}:${externalUserId}`;
};

/**
 * Every connection of an environment, so the server can drop them all at once
 * (e.g. when the environment's project is deleted).
 */
export const buildEnvironmentRoomId = (environmentId: string): string => {
  return `environment:${environmentId}`;
};

// ============================================================================
// Session Extraction Functions
// ============================================================================

/**
 * Extract content session from socket client data by content type
 * For singleton types (FLOW, CHECKLIST, BANNER) only
 * @param socketData - The socket client data
 * @param contentType - The content type
 * @returns The content session or null
 */
export const extractSessionByContentType = (
  socketData: SocketData,
  contentType: ContentDataType,
): CustomContentSession | null => {
  const { flowSession, checklistSession, bannerSession, resourceCenterSession } = socketData;
  switch (contentType) {
    case ContentDataType.FLOW:
      return flowSession ?? null;
    case ContentDataType.CHECKLIST:
      return checklistSession ?? null;
    case ContentDataType.BANNER:
      return bannerSession ?? null;
    case ContentDataType.RESOURCE_CENTER:
      return resourceCenterSession ?? null;
    default:
      return null;
  }
};

/**
 * Extract content sessions array from socket client data by content type
 * For multi-instance types (LAUNCHER) only
 * @param socketData - The socket client data
 * @param contentType - The content type
 * @returns Array of sessions for the content type
 */
export const extractSessionsByContentType = (
  socketData: SocketData,
  contentType: ContentDataType,
): CustomContentSession[] => {
  if (contentType === ContentDataType.LAUNCHER) {
    return socketData.launcherSessions ?? [];
  }
  if (contentType === ContentDataType.EMBED) {
    return socketData.embedSessions ?? [];
  }
  if (contentType === ContentDataType.TRACKER) {
    return socketData.trackerSessions ?? [];
  }
  return [];
};

/**
 * Extract content type by session id
 * @param socketData - The socket client data
 * @param sessionId - The session id
 * @returns The content type or null
 */
export const extractContentTypeBySessionId = (
  socketData: SocketData,
  sessionId: string,
): ContentDataType | null => {
  const { flowSession, checklistSession, bannerSession } = socketData;
  if (flowSession?.id === sessionId) {
    return ContentDataType.FLOW;
  }
  if (checklistSession?.id === sessionId) {
    return ContentDataType.CHECKLIST;
  }
  if (bannerSession?.id === sessionId) {
    return ContentDataType.BANNER;
  }
  return null;
};

/**
 * Extract excluded content IDs based on current content type and client data
 * Only excludes the same content type to avoid conflicts between different content types
 * @param socketData - The socket client data
 * @param contentType - The current content type
 * @returns Array of content IDs to exclude
 */
export const extractExcludedContentIds = (
  socketData: SocketData,
  contentType: ContentDataType,
): string[] => {
  const {
    lastDismissedFlowId,
    lastDismissedChecklistId,
    lastDismissedBannerId,
    lastDismissedResourceCenterId,
  } = socketData;

  return [
    contentType === ContentDataType.FLOW && lastDismissedFlowId,
    contentType === ContentDataType.CHECKLIST && lastDismissedChecklistId,
    contentType === ContentDataType.BANNER && lastDismissedBannerId,
    contentType === ContentDataType.RESOURCE_CENTER && lastDismissedResourceCenterId,
  ].filter(Boolean) as string[];
};

// ============================================================================
// Condition Categorization and Processing Functions
// ============================================================================

/**
 * Categorize client conditions into preserved, untrack, and track groups
 * @param clientConditions - Current client conditions
 * @param trackConditions - New conditions to track
 * @returns Object with categorized conditions
 */
export const categorizeClientConditions = (
  clientConditions: ClientCondition[] | undefined,
  trackConditions: TrackCondition[] | undefined,
) => {
  const trackIds = new Set(trackConditions?.map((c) => c.condition.id) ?? []);
  const clientIds = new Set(clientConditions?.map((c) => c.conditionId) ?? []);

  return {
    preservedConditions: clientConditions?.filter((c) => trackIds.has(c.conditionId)) ?? [],
    conditionsToUntrack: clientConditions?.filter((c) => !trackIds.has(c.conditionId)) ?? [],
    conditionsToTrack: trackConditions?.filter((c) => !clientIds.has(c.condition.id)) ?? [],
  };
};

/**
 * Calculate remaining client conditions by filtering out successfully processed ones
 * @param originalConditions - The original array of client conditions
 * @param processedConditions - Array of client conditions that were successfully processed
 * @returns Array of client conditions that were not successfully processed
 */
export const calculateRemainingClientConditions = (
  originalConditions: ClientCondition[],
  processedConditions: ClientCondition[],
): ClientCondition[] => {
  return originalConditions.filter(
    (condition) =>
      !processedConditions.some((processed) => processed.conditionId === condition.conditionId),
  );
};

/**
 * Calculate remaining condition wait timers by filtering out successfully processed ones
 * @param originalTimers - The original array of condition wait timers
 * @param processedTimers - Array of condition wait timers that were successfully processed
 * @returns Array of condition wait timers that were not successfully processed
 */
export const calculateRemainingConditionWaitTimers = (
  originalTimers: ConditionWaitTimer[],
  processedTimers: ConditionWaitTimer[],
): ConditionWaitTimer[] => {
  return originalTimers.filter(
    (timer) => !processedTimers.some((processed) => processed.versionId === timer.versionId),
  );
};

/**
 * Filter and preserve client conditions based on content type filter
 * @param clientConditions - All client conditions
 * @param cleanupContentTypes - Optional array of content types to cleanup for
 * @returns Object containing filtered and preserved conditions (always returns arrays, never undefined)
 */
export const filterAndPreserveConditions = (
  clientConditions: ClientCondition[],
  cleanupContentTypes?: ContentDataType[],
): {
  filteredConditions: ClientCondition[];
  preservedConditions: ClientCondition[];
} => {
  const filteredConditions = cleanupContentTypes
    ? clientConditions.filter((c) => cleanupContentTypes.includes(c.contentType))
    : clientConditions;

  const preservedConditions = cleanupContentTypes
    ? clientConditions.filter((c) => !cleanupContentTypes.includes(c.contentType))
    : [];

  return {
    filteredConditions,
    preservedConditions,
  };
};

/**
 * Filter and preserve condition wait timers based on content type filter
 * @param waitTimers - All condition wait timers
 * @param cleanupContentTypes - Optional array of content types to cleanup for
 * @returns Object containing filtered and preserved wait timers (always returns arrays, never undefined)
 */
export const filterAndPreserveWaitTimers = (
  waitTimers: ConditionWaitTimer[],
  cleanupContentTypes?: ContentDataType[],
): {
  filteredWaitTimers: ConditionWaitTimer[];
  preservedWaitTimers: ConditionWaitTimer[];
} => {
  const filteredWaitTimers = cleanupContentTypes
    ? waitTimers.filter((t) => cleanupContentTypes.includes(t.contentType))
    : waitTimers;

  const preservedWaitTimers = cleanupContentTypes
    ? waitTimers.filter((t) => !cleanupContentTypes.includes(t.contentType))
    : [];

  return {
    filteredWaitTimers,
    preservedWaitTimers,
  };
};

/**
 * Convert TrackCondition array to ClientCondition array
 * @param trackConditions - Array of track conditions to convert
 * @returns Array of client conditions
 */
export const convertToClientConditions = (trackConditions: TrackCondition[]): ClientCondition[] => {
  return trackConditions.map((trackCondition) => ({
    contentId: trackCondition.contentId,
    contentType: trackCondition.contentType,
    versionId: trackCondition.versionId,
    conditionId: trackCondition.condition.id,
    isActive: false, // Default to inactive state
  }));
};

// ============================================================================
// Session Categorization Functions
// ============================================================================

/**
 * Composite identity key for batch session diffing. Tracker sessions carry no
 * biz session id, so identity degrades to the content id component — every
 * consumer matching batch sessions (categorization, change detection, and the
 * unchanged-set exclusion in handleBatchSessions) must use this same key; a
 * raw id compare treats all id-less sessions as one.
 */
export const getSessionKey = (session: CustomContentSession) =>
  `${session.id}:${session.content.id}`;

/**
 * Efficiently categorize sessions into new, removed, and preserved groups
 * Uses Set/Map for O(1) lookup performance while maintaining readable filter syntax
 * @param currentSessions - Current sessions
 * @param targetSessions - Target sessions
 * @returns Object containing categorized sessions
 */
export const categorizeSessions = (
  currentSessions: CustomContentSession[],
  targetSessions: CustomContentSession[],
): {
  newSessions: CustomContentSession[];
  removedSessions: CustomContentSession[];
  preservedSessions: CustomContentSession[];
} => {
  // Create Sets for O(1) lookup performance
  const targetContentIds = new Set(targetSessions.map((session) => session.content.id));
  const currentSessionKeys = new Set(currentSessions.map(getSessionKey));

  // Categorize sessions using helper function for cleaner code
  const newSessions = targetSessions.filter(
    (session) => !currentSessionKeys.has(getSessionKey(session)),
  );
  const preservedSessions = targetSessions.filter((session) =>
    currentSessionKeys.has(getSessionKey(session)),
  );

  const removedSessions = currentSessions.filter(
    (session) => !targetContentIds.has(session.content.id),
  );

  return {
    newSessions,
    removedSessions,
    preservedSessions,
  };
};

/**
 * Detect changed preserved sessions by comparing with current sessions
 * Filters preserved sessions that have changes compared to their corresponding current sessions
 * @param currentSessions - Current sessions to compare against
 * @param preservedSessions - Preserved sessions to check for changes
 * @returns Array of preserved sessions that have changes
 */
export const detectChangedPreservedSessions = (
  currentSessions: CustomContentSession[],
  preservedSessions: CustomContentSession[],
): CustomContentSession[] => {
  return preservedSessions.filter((session) => {
    const oldSession = currentSessions.find(
      (currentSession) => getSessionKey(currentSession) === getSessionKey(session),
    );
    if (!oldSession) {
      return false;
    }
    return hasContentSessionChanges(oldSession, session);
  });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The wait timers a client declares on its handshake (ADR 0018 §6), kept
 * only where well formed: a malformed entry would throw in the auto-start
 * filter and take every later evaluation of this connection down with it.
 */
export const sanitizeWaitTimers = (value: unknown): ConditionWaitTimer[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is ConditionWaitTimer =>
      isRecord(item) &&
      typeof item.contentId === 'string' &&
      typeof item.contentType === 'string' &&
      typeof item.versionId === 'string' &&
      typeof item.waitTime === 'number' &&
      Number.isFinite(item.waitTime) &&
      item.waitTime >= 0 &&
      (item.activated === undefined || typeof item.activated === 'boolean'),
  );
};

/** The capabilities an SDK declares on its handshake, kept only where well formed. */
export const sanitizeCapabilities = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter(
      (item): item is string => typeof item === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(item),
    )
    .slice(0, 16);
};

/** Whether the connection's SDK declared the capability (an absent list declares none). */
export const hasSdkCapability = (socketData: SocketData, capability: string): boolean =>
  socketData.capabilities?.includes(capability) ?? false;

/**
 * The SDK bundle version a client declares on its handshake: a short
 * version string, or nothing. Older bundles declare none. It is client
 * input, kept only to be stored on the connection and named in its log
 * line; anything but a short version-shaped string is dropped.
 */
export const sanitizeSdkVersion = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return /^[0-9A-Za-z.+-]{1,32}$/.test(trimmed) ? trimmed : undefined;
};

/** The client conditions a client declares on its handshake, kept only where well formed. */
export const sanitizeClientConditions = (value: unknown): ClientCondition[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is ClientCondition =>
      isRecord(item) &&
      typeof item.contentId === 'string' &&
      typeof item.contentType === 'string' &&
      typeof item.versionId === 'string' &&
      typeof item.conditionId === 'string' &&
      (item.isActive === undefined || typeof item.isActive === 'boolean'),
  );
};
