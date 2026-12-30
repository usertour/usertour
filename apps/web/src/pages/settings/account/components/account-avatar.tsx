import { MAX_AVATAR_SOURCE_BYTES } from '@usertour/constants';
import { useUserFileMutations } from '@usertour/data';
import { UserFilePurpose } from '@usertour/types';
import { RiCameraLine } from '@usertour/icons';
import { Button, DestructiveConfirmDialog, UserAvatar, useToast } from '@usertour/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUploadUnavailable } from '@/components/upload';
import { useAppContext } from '@/contexts/app-context';
import { useFileUploadEnabled } from '@/hooks/use-file-upload';
import { AvatarCropDialog } from './avatar-crop-dialog';

const formats = ['image/jpeg', 'image/png', 'image/webp'];

export const AccountAvatar = () => {
  const { userInfo } = useAppContext();
  const enabled = useFileUploadEnabled();
  const { remove } = useUserFileMutations();
  const { t } = useTranslation();
  const { toast } = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File>();
  const [removing, setRemoving] = useState(false);
  const url = userInfo?.uploadedAvatarUrl;
  const disabled = !enabled || !userInfo || removing || !!photo;
  const openPicker = () => picker.current?.click();

  const selectPhoto = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!formats.includes(file.type) || !file.size || file.size > MAX_AVATAR_SOURCE_BYTES) {
      toast({ variant: 'destructive', title: t('settings.account.profile.avatar.invalid') });
      return;
    }
    setPhoto(file);
  };

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{t('settings.account.profile.avatar.label')}</h4>
      <div className="flex items-center gap-4">
        <button
          type="button"
          aria-label={t('settings.account.profile.avatar.choose')}
          className="group relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          disabled={disabled}
          onClick={openPicker}
        >
          <UserAvatar
            seed={userInfo?.id}
            src={url}
            name={userInfo?.name}
            size="lg"
            className="h-16 w-16"
          />
          {!disabled && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <RiCameraLine className="h-5 w-5" aria-hidden />
            </span>
          )}
        </button>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={picker}
              type="file"
              hidden
              accept={formats.join(',')}
              onChange={(event) => selectPhoto(event.currentTarget)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={openPicker}
            >
              {url
                ? t('settings.account.profile.avatar.replace')
                : t('settings.account.profile.avatar.upload')}
            </Button>
            {url && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setRemoving(true)}
              >
                {t('settings.account.profile.avatar.remove')}
              </Button>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {enabled ? t('settings.account.profile.avatar.hint') : <FileUploadUnavailable />}
          </div>
        </div>
      </div>
      {photo && <AvatarCropDialog file={photo} onClose={() => setPhoto(undefined)} />}
      <DestructiveConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('settings.account.profile.avatar.remove')}
        description={t('settings.account.profile.avatar.removeDescription')}
        confirmLabel={t('settings.account.profile.avatar.remove')}
        cancelLabel={t('settings.common.cancel')}
        invoke={async () => !!(await remove(UserFilePurpose.PROFILE_AVATAR))}
        successToast={t('settings.account.profile.avatar.removed')}
        failureToast={t('settings.account.profile.avatar.failed')}
      />
    </div>
  );
};
