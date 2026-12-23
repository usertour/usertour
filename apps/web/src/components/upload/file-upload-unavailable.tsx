import { cn } from '@usertour/tailwind';
import { useTranslation } from 'react-i18next';

import { ExternalLink } from '@/components/external-link';

const FILE_STORAGE_DOCS_HREF = 'https://docs.usertour.io/open-source/env';

/** Why an upload entry point is disabled: this instance has no file storage. */
export const FileUploadUnavailable = ({ className }: { className?: string }) => {
  const { t } = useTranslation();
  return (
    <span className={cn('text-xs text-muted-foreground', className)}>
      {t('components.upload.unavailable')}{' '}
      <ExternalLink href={FILE_STORAGE_DOCS_HREF}>
        {t('components.upload.setUpStorage')}
      </ExternalLink>
    </span>
  );
};
