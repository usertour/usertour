'use client';

import { Button, CardContent, CardHeader, CardTitle, ScrollArea } from '@usertour/ui';
import { RiArrowLeftSLine } from '@usertour/icons';
import { useTranslation } from 'react-i18next';
import { ContentAlignment } from '@/pages/contents/components/builder/components/content-alignment';
import { useLauncherEditor } from '@/pages/contents/components/builder/launcher/use-launcher-editor';
import {
  FloatingSidebarPanel,
  SubViewSaveFooter,
} from '@/pages/contents/components/builder/components/sidebar';
import { LauncherPlacement } from '@/pages/contents/components/builder/launcher/components/launcher-placement';
import { useSubViewCommitter } from '@/pages/contents/components/builder/core';
import { useCallback, useLayoutEffect } from 'react';

const LauncherTargetHeader = () => {
  const { backToLauncher, setLauncherTarget } = useLauncherEditor();
  const { t } = useTranslation();

  const handleBackToLauncher = () => {
    backToLauncher();
    setLauncherTarget(undefined);
  };

  return (
    <CardHeader className="flex-none border-b border-border/50 px-5 py-4">
      <CardTitle className="flex flex-row space-x-1 text-base font-medium items-center pr-16">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleBackToLauncher}
          className="mr-1.5 size-7 shrink-0 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <RiArrowLeftSLine className="h-5 w-5" />
        </Button>
        <span className="truncate">{t('contentBuilder.launcher.targetSettings')}</span>
      </CardTitle>
    </CardHeader>
  );
};

const LauncherTargetBody = () => {
  const { launcherTarget, setLauncherTarget } = useLauncherEditor();

  if (!launcherTarget) {
    return null;
  }

  return (
    <CardContent className="grow overflow-hidden p-0">
      <ScrollArea className="h-full">
        <div className="flex-col space-y-3 p-4">
          <LauncherPlacement />
          <ContentAlignment
            initialValue={launcherTarget.alignment}
            onChange={(value) => {
              setLauncherTarget((prev) => {
                if (prev) {
                  return {
                    ...prev,
                    alignment: value,
                  };
                }
              });
            }}
          />
        </div>
      </ScrollArea>
    </CardContent>
  );
};

const LauncherTargetFooter = () => {
  const {
    isLoading,
    launcherTarget,
    backToLauncher,
    updateData: updateLocalData,
    setLauncherTarget,
  } = useLauncherEditor();

  const commitTarget = useCallback((): boolean => {
    if (launcherTarget) {
      updateLocalData({ target: launcherTarget });
    }
    return true;
  }, [launcherTarget, updateLocalData]);

  useSubViewCommitter({
    draft: launcherTarget,
    commit: commitTarget,
  });

  const handleSave = useCallback(() => {
    commitTarget();
    backToLauncher();
    setLauncherTarget(undefined);
  }, [commitTarget, backToLauncher, setLauncherTarget]);

  return <SubViewSaveFooter isLoading={isLoading} onSave={handleSave} />;
};

export const LauncherTarget = () => {
  const { data, setLauncherTarget } = useLauncherEditor();
  // Seed the target draft from currentVersion when the sub-view mounts, so
  // nav, deep-link and refresh all land on a populated panel. Layout effect
  // (before paint) because the body gates on `launcherTarget` — seeding
  // post-paint would flash a blank frame.
  useLayoutEffect(() => {
    setLauncherTarget(data.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <FloatingSidebarPanel width={320}>
      <LauncherTargetHeader />
      <LauncherTargetBody />
      <LauncherTargetFooter />
    </FloatingSidebarPanel>
  );
};

LauncherTarget.displayName = 'LauncherTarget';
