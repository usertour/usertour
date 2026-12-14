import type { SegmentBizType } from '@usertour/data';
import { ContentLoading } from '@usertour/ui';
import { useAppContext } from '@/contexts/app-context';
import { ContentDetailUIProvider } from '@/contexts/content-detail-ui-context';
import { ScrollRootProvider } from '@/contexts/scroll-root-context';
import { UploadProjectProvider } from '@/contexts/upload-project-context';
import { Unavailable } from '@/components/unavailable';
import { useContentDetail } from '@/hooks/use-content-detail';
import { useContentVersionList } from '@/hooks/use-content-version-list';
import { useSegmentList } from '@/hooks/use-segment-list';
import { useThemeList } from '@/hooks/use-theme-list';
import { ContentTypeName } from '@usertour/types';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContentDetailAnalytics } from './tabs/analytics/content-detail-analytics';
import { ContentDetailVersion } from './tabs/versions/content-detail-version';
import { ContentLocalizationList } from './tabs/localization/content-localization-list';
import { ContentDetailContent } from './tabs/overview/content-detail-content';
import { ContentDetailHeader } from './components/content-detail-header';
import { ContentDetailNotFound } from './components/content-detail-not-found';
import { ContentDetailSettings } from './tabs/overview/content-detail-settings';
import { ContentDetailTrackerEditor } from './tabs/overview/content-detail-tracker-editor';
import { ContentDetailAnnouncementEditor } from './tabs/overview/content-detail-announcement-editor';

export interface ContentDetailViewProps {
  contentId: string;
  type: string;
  contentType: ContentTypeName;
}

// bizType filter for the segment hook. Module-level constant keeps
// the reference stable across renders so `useSegmentList`'s `useMemo`
// deps don't re-compute the filtered list every paint.
const SEGMENT_BIZ_TYPES: readonly SegmentBizType[] = ['COMPANY', 'USER'];

// Inner component that pulls server data via hooks. Replaces the
// previous `ContentDetailProviderWrapper` + `useContentDetailProviderWrapper`
// shape — the aggregator was just composing six Providers and
// summing their loading flags, which is what `useContentDetail` /
// `useContentVersion` / `useContentVersionList` plus the existing
// list-context loadings now do directly. Cleaner, and removes the
// latent "themeListLoading kicks first-load blank-gate" footgun.
const ContentDetailViewInner = (props: ContentDetailViewProps) => {
  const { type, contentId, contentType } = props;
  const { environment } = useAppContext();
  const {
    content,
    loading: contentLoading,
    error: contentError,
    refetch,
    // The failure is drawn below when there is no content; with content on
    // screen the header's and tabs' observers announce a failed refresh.
  } = useContentDetail(contentId, { notifyOnError: false });
  const { versionList, loading: versionListLoading } = useContentVersionList(contentId);
  const { themeList, loading: themeLoading } = useThemeList();
  const { segmentList, loading: segmentLoading } = useSegmentList(
    environment?.id,
    SEGMENT_BIZ_TYPES,
  );
  const { t } = useTranslation();

  // DOM node of the outer overflow div, published through context to any
  // infinite-scroll list inside (`VersionHistoryList`, etc.).
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);

  // First-load gating — `loading && !data` so background refetches
  // (e.g. theme list refetch after a setting change) don't unmount
  // the entire detail tree. Same lesson as the v0.8.4 builder fix.
  //
  // Intentionally NOT gating on `(versionLoading && !version)`. When a
  // restore / publish-then-edit mutation creates a new edited version,
  // `content.editedVersionId` flips, `useContentVersion` switches to a
  // fresh cache slot, and `version` is briefly `null` while the new
  // version loads. The old gate misread that transient `null` as
  // "first load" and replaced the whole tree with `ContentLoading`,
  // producing a page-wide flash. Panels that genuinely need
  // `editedVersion` (`ContentDetailContent` / Settings /
  // TrackerEditor) already self-gate with `if (!version) return null;`,
  // so the brief null state shows as a blank content area at worst —
  // and tabs that don't need `editedVersion` (Versions, Analytics)
  // are entirely undisturbed.
  const isLoading =
    (contentLoading && !content) ||
    (versionListLoading && versionList.length === 0) ||
    (themeLoading && (!themeList || themeList.length === 0)) ||
    (segmentLoading && (!segmentList || segmentList.length === 0));

  if (isLoading) {
    return <ContentLoading message={t('common.loading')} />;
  }

  // A failed load is an error, not an absence: only a delivered null means
  // the content is gone.
  if (contentError && !content) {
    return (
      <Unavailable
        title={t('appError.content.title')}
        description={t('appError.content.description')}
        onRetry={refetch}
      />
    );
  }

  // Server returns null for soft-deleted (or otherwise inaccessible) content.
  // Header + body sub-components all assume a Content object and silently
  // collapse to blank without it, so short-circuit with an explicit empty
  // state instead.
  if (!content) {
    return <ContentDetailNotFound contentType={contentType} />;
  }

  return (
    // AdminShellMuted's content card uses `flex h-full w-full` (default
    // flex-row) for its inner sidebar-wrapper. Without an explicit flex-col
    // here, header + route content would sit side-by-side instead of stacked.
    //
    // `setScrollRoot` captures the actual scrolling element so descendants
    // running `useInfiniteScroll` can register it as the IntersectionObserver
    // root via context; without this the IO measures against the window
    // viewport and infinite-scroll lists never settle inside an inner
    // overflow.
    <div ref={setScrollRoot} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <UploadProjectProvider projectId={content.projectId ?? undefined}>
        <ScrollRootProvider value={scrollRoot}>
          <ContentDetailHeader />
          {type === 'detail' && contentType === ContentTypeName.TRACKERS && (
            <div className="px-6 py-8 xl:px-8">
              <ContentDetailTrackerEditor />
            </div>
          )}
          {type === 'detail' && contentType === ContentTypeName.ANNOUNCEMENTS && (
            <div className="px-6 py-8 xl:px-8">
              <ContentDetailAnnouncementEditor />
            </div>
          )}
          {type === 'detail' &&
            contentType !== ContentTypeName.TRACKERS &&
            contentType !== ContentTypeName.ANNOUNCEMENTS && (
              <div className="px-6 py-8 xl:px-8">
                <div className="flex flex-row space-x-8 justify-center max-w-screen-xl mx-auto">
                  <ContentDetailSettings />
                  <ContentDetailContent />
                </div>
              </div>
            )}
          {type === 'versions' && <ContentDetailVersion />}
          {type === 'analytics' && <ContentDetailAnalytics contentId={contentId} />}
          {type === 'localization' && <ContentLocalizationList />}
        </ScrollRootProvider>
      </UploadProjectProvider>
    </div>
  );
};

ContentDetailViewInner.displayName = 'ContentDetailViewInner';

export const ContentDetailView = (props: ContentDetailViewProps) => {
  const { contentId, contentType } = props;

  // Theme / segment / event lists are all hook-based now — Apollo
  // shared-cache makes them dedupe across the subtree without a
  // Provider hop.
  return (
    <ContentDetailUIProvider contentId={contentId} contentType={contentType}>
      <ContentDetailViewInner {...props} />
    </ContentDetailUIProvider>
  );
};

ContentDetailView.displayName = 'ContentDetailView';
