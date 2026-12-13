import { useCallback, useState } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  UnderlineTabsList,
  UnderlineTabsTrigger,
  UnderlineTabsContent,
  TooltipProvider,
} from '@usertour/ui';
import { cn } from '@usertour/tailwind';
import { FilePurpose, LauncherIconSource } from '@usertour/types';
import { useTranslation } from 'react-i18next';
import { useUploadRequest } from '@/components/upload';
import { TAB_VALUES } from '@/pages/contents/components/builder/components/icon-picker/constants';
import { getActiveText } from '@/pages/contents/components/builder/components/icon-picker/utils';
import { useIconTab } from '@/pages/contents/components/builder/components/icon-picker/hooks/use-icon-tab';
import { IconTriggerButton } from '@/pages/contents/components/builder/components/icon-picker/icon-trigger-button';
import { BuiltinIconTab } from '@/pages/contents/components/builder/components/icon-picker/builtin-icon-tab';
import { UploadIconTab } from '@/pages/contents/components/builder/components/icon-picker/upload-icon-tab';
import { UrlIconTab } from '@/pages/contents/components/builder/components/icon-picker/url-icon-tab';
import type { IconPickerProps } from '@/pages/contents/components/builder/components/icon-picker/types';

export const IconPicker = ({
  type,
  iconSource = LauncherIconSource.BUILTIN,
  iconUrl,
  zIndex,
  showNoIcon = false,
  showInherit = false,
  onChange,
}: IconPickerProps) => {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const hasBothExtraTabs = showNoIcon && showInherit;
  const popoverWidthClassName = hasBothExtraTabs ? 'w-80' : 'w-72';

  const activeText = getActiveText(iconSource, type);

  const { activeTab, handleTabChange } = useIconTab({
    iconSource,
  });

  const handleUploadSuccess = useCallback(
    (url: string) => {
      onChange({
        iconType: type,
        iconSource: LauncherIconSource.UPLOAD,
        iconUrl: url,
      });
      setOpen(false);
    },
    [onChange, type],
  );

  // Held here, not in the upload tab: the tab unmounts when the popover
  // closes, which would abort an upload the user expects to finish.
  const {
    customRequest,
    cancel: cancelUpload,
    isUploading,
    uploadEnabled,
  } = useUploadRequest({
    purpose: FilePurpose.CONTENT_ICON,
    onUploaded: handleUploadSuccess,
  });

  // Every choice other than an upload goes through here. Picking something
  // else mid-upload means the user changed their mind, so the upload is
  // dropped instead of overwriting the choice when it finishes.
  const choose = useCallback(
    (value: Parameters<IconPickerProps['onChange']>[0]) => {
      cancelUpload();
      onChange(value);
    },
    [cancelUpload, onChange],
  );

  const handleInherit = useCallback(() => {
    choose({
      iconType: '',
      iconSource: LauncherIconSource.INHERIT,
      iconUrl: undefined,
    });
    setOpen(false);
  }, [choose]);

  const handleNoIcon = useCallback(() => {
    choose({
      iconType: '',
      iconSource: LauncherIconSource.NONE,
      iconUrl: undefined,
    });
    setOpen(false);
  }, [choose]);

  const handleIconSelect = useCallback(
    (selectedName: string) => {
      choose({
        iconType: selectedName,
        iconSource: LauncherIconSource.BUILTIN,
        iconUrl: undefined,
      });
      setOpen(false);
    },
    [choose],
  );

  const handleUrlSubmit = useCallback(
    (url: string) => {
      choose({
        iconType: type,
        iconSource: LauncherIconSource.URL,
        iconUrl: url,
      });
      setOpen(false);
    },
    [choose, type],
  );

  const handleRemoveUploadedIcon = useCallback(() => {
    choose({
      iconType: type,
      iconSource: LauncherIconSource.BUILTIN,
      iconUrl: undefined,
    });
  }, [choose, type]);

  const handleTabValueChange = useCallback(
    (value: string) => {
      if (value === TAB_VALUES.INHERIT) {
        handleInherit();
        return;
      }
      if (value === TAB_VALUES.NONE) {
        handleNoIcon();
        return;
      }

      handleTabChange(value);
    },
    [handleInherit, handleNoIcon, handleTabChange],
  );

  return (
    <TooltipProvider>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <IconTriggerButton
            iconSource={iconSource}
            iconUrl={iconUrl}
            iconType={type}
            activeText={activeText}
          />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={5}
          className="z-50 w-full p-0"
          style={{
            zIndex: zIndex + 1,
          }}
        >
          <div className={cn('space-y-3 rounded p-4', popoverWidthClassName)}>
            <Tabs value={activeTab} onValueChange={handleTabValueChange}>
              <UnderlineTabsList>
                {showInherit && (
                  <UnderlineTabsTrigger value="inherit">
                    {t('contentBuilder.iconPicker.tabDefault')}
                  </UnderlineTabsTrigger>
                )}
                <UnderlineTabsTrigger value="builtin">
                  {t('contentBuilder.iconPicker.tabBuiltin')}
                </UnderlineTabsTrigger>
                <UnderlineTabsTrigger value="upload">
                  {t('contentBuilder.iconPicker.tabUpload')}
                </UnderlineTabsTrigger>
                <UnderlineTabsTrigger value="url">
                  {t('contentBuilder.iconPicker.tabUrl')}
                </UnderlineTabsTrigger>
                {showNoIcon && (
                  <UnderlineTabsTrigger value="none">
                    {t('contentBuilder.iconPicker.tabNone')}
                  </UnderlineTabsTrigger>
                )}
              </UnderlineTabsList>
              {showInherit && (
                <UnderlineTabsContent value="inherit">
                  <div className="py-4 text-center text-sm text-muted-foreground">
                    {t('contentBuilder.iconPicker.inheritDescription')}
                  </div>
                </UnderlineTabsContent>
              )}
              {showNoIcon && (
                <UnderlineTabsContent value="none">
                  <div className="py-4 text-center text-sm text-muted-foreground">
                    {t('contentBuilder.iconPicker.noneDescription')}
                  </div>
                </UnderlineTabsContent>
              )}
              <UnderlineTabsContent value="builtin">
                <BuiltinIconTab selectedType={type} onIconSelect={handleIconSelect} />
              </UnderlineTabsContent>
              <UnderlineTabsContent value="upload">
                <UploadIconTab
                  iconUrl={iconUrl}
                  iconSource={iconSource}
                  customRequest={customRequest}
                  isUploading={isUploading}
                  uploadEnabled={uploadEnabled}
                  onRemove={handleRemoveUploadedIcon}
                />
              </UnderlineTabsContent>
              <UnderlineTabsContent value="url">
                <UrlIconTab
                  iconUrl={iconUrl}
                  iconSource={iconSource}
                  onUrlSubmit={handleUrlSubmit}
                  isUploading={false}
                />
              </UnderlineTabsContent>
            </Tabs>
          </div>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
};
IconPicker.displayName = 'IconPicker';
