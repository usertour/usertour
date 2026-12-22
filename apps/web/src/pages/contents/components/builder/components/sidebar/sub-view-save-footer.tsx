import { SpinnerIcon } from '@usertour/icons';
import { Button, CardFooter } from '@usertour/ui';
import { useTranslation } from 'react-i18next';
import { useHasPendingUploads } from '@/hooks/use-pending-uploads';

export interface SubViewSaveFooterProps {
  // Commits the sub-view's draft (step, tab, block, item, target…) and returns
  // to the main view.
  onSave: () => void;
  isLoading?: boolean;
  // Defaults to Save.
  label?: string;
}

// The Save footer of every builder sub-view. It waits for image uploads:
// saving mid-upload would commit the draft without the new image, and leaving
// the sub-view unmounts the uploader, which aborts the upload. Builder-internal
// navigation isn't covered by the leave guard, so the gate lives here.
export const SubViewSaveFooter = (props: SubViewSaveFooterProps) => {
  const { onSave, isLoading = false, label } = props;
  const { t } = useTranslation();
  const isUploading = useHasPendingUploads();
  const busy = isLoading || isUploading;

  return (
    <CardFooter className="flex-none border-t border-border/50 p-4">
      <Button className="w-full h-10" disabled={busy} onClick={() => onSave()}>
        {busy && <SpinnerIcon className="mr-2 h-4 w-4 animate-spin" />}
        {isUploading
          ? t('components.upload.uploading')
          : (label ?? t('contentBuilder.common.save'))}
      </Button>
    </CardFooter>
  );
};
SubViewSaveFooter.displayName = 'SubViewSaveFooter';
