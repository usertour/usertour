import { hasStepBody } from '@usertour/helpers';
import { useAppContext } from '@/contexts/app-context';
import { useContentDetailUI } from '@/contexts/content-detail-ui-context';
import { useEnvironmentList } from '@/hooks/use-environment-list';
import { useContentDetail } from '@/hooks/use-content-detail';
import { useContentVersion } from '@/hooks/use-content-version';
import { useHasPendingUploads } from '@/hooks/use-pending-uploads';
import { isPublishedInAllEnvironments } from '@/utils/content';
import { ContentDataType } from '@usertour/types';
import { useMemo } from 'react';

export const useContentPublishState = () => {
  const { contentId, isSaving } = useContentDetailUI();
  const { content } = useContentDetail(contentId);
  const { version } = useContentVersion(content?.editedVersionId);
  const { isViewOnly } = useAppContext();
  const { environmentList } = useEnvironmentList();
  // An image still uploading isn't in the version yet; publishing now would
  // ship the content without it.
  const isUploading = useHasPendingUploads();

  return useMemo(() => {
    if (isPublishedInAllEnvironments(content, environmentList, version?.id)) {
      return true;
    }

    if (isViewOnly || isSaving || isUploading) {
      return true;
    }

    // Step-bodied content (flow, embed) needs at least one step to publish —
    // an empty one has nothing for the runtime to render.
    if (hasStepBody(content?.type)) {
      return !version?.steps?.length;
    }

    // Announcement needs a title — it's the headline shown in the list and
    // detail; publishing an untitled announcement renders a blank row.
    if (content?.type === ContentDataType.ANNOUNCEMENT) {
      const announcementData = (version?.data ?? {}) as { title?: string };
      return !announcementData.title?.trim();
    }

    if (content?.type !== ContentDataType.TRACKER) {
      return false;
    }

    let versionData: Record<string, unknown> = {};
    if (typeof version?.data === 'string') {
      try {
        versionData = JSON.parse(version.data) as Record<string, unknown>;
      } catch {
        versionData = {};
      }
    } else {
      versionData = (version?.data as Record<string, unknown> | null) ?? {};
    }
    const trackerEventId = versionData?.eventId;
    const trackerConditions = (version?.config as { autoStartRules?: unknown[] } | undefined)
      ?.autoStartRules;

    return !trackerEventId || !trackerConditions?.length;
  }, [content, version, environmentList, isViewOnly, isSaving, isUploading]);
};
