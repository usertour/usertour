import { RiCheckLine } from '@usertour/icons';
import { useTranslation } from 'react-i18next';
import { useHasPendingUploads } from '@/hooks/use-pending-uploads';

export interface BuilderSaveButtonProps {
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  onSave: () => void;
  disabled?: boolean;
}

export const BuilderSaveButton = (props: BuilderSaveButtonProps) => {
  const { hasUnsavedChanges, isSaving, onSave, disabled } = props;
  const { t } = useTranslation();
  // An image still uploading isn't in the draft yet; saving now would save
  // the theme without it.
  const isUploading = useHasPendingUploads();
  if (disabled) return null;

  if (!hasUnsavedChanges && !isSaving && !isUploading) {
    return (
      <span className="inline-flex h-7.5 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground">
        <RiCheckLine className="h-3.5 w-3.5" />
        {t('themeBuilder.chrome.saved')}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onSave}
      disabled={isSaving || isUploading}
      className="inline-flex h-7.5 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
    >
      {isUploading
        ? t('components.upload.uploading')
        : isSaving
          ? t('themeBuilder.chrome.saving')
          : t('themeBuilder.chrome.save')}
    </button>
  );
};
