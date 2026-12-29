import { MAX_AVATAR_BYTES } from '@usertour/constants';
import { useAvatarMutations } from '@usertour/data';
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
  const { remove } = useAvatarMutations();
  const { t } = useTranslation();
  const { toast } = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File>();
  const [removing, setRemoving] = useState(false);
  const url = userInfo?.uploadedAvatarUrl;

  const selectPhoto = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!formats.includes(file.type) || !file.size || file.size > MAX_AVATAR_BYTES) {
      toast({ variant: 'destructive', title: t('settings.account.profile.avatar.invalid') });
      return;
    }
    setPhoto(file);
  };

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">{t('settings.account.profile.avatar.label')}</h4>
      <div className="flex items-center gap-4">
        <UserAvatar
          seed={userInfo?.id}
          src={url}
          name={userInfo?.name}
          size="lg"
          className="h-16 w-16"
        />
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
              disabled={!enabled || !userInfo}
              onClick={() => picker.current?.click()}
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
        invoke={async () => !!(await remove())}
        successToast={t('settings.account.profile.avatar.removed')}
        failureToast={t('settings.account.profile.avatar.failed')}
      />
    </div>
  );
};
