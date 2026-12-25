import { useAppContext } from '@/contexts/app-context';
import { Trans } from 'react-i18next';

const linkProps = {
  target: '_blank',
  rel: 'noopener noreferrer',
  className: 'underline underline-offset-4 hover:text-primary',
};

export const LegalNotice = () => {
  const { globalConfig } = useAppContext();
  if (globalConfig?.isSelfHostedMode !== false) {
    return null;
  }

  return (
    <p className="text-center text-sm text-muted-foreground">
      <Trans
        i18nKey="auth.legalNotice"
        components={{
          terms: <a href="https://www.usertour.io/terms" {...linkProps} />,
          privacy: <a href="https://www.usertour.io/privacy" {...linkProps} />,
        }}
      />
    </p>
  );
};
