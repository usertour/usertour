import { useLegalConfig } from '@/hooks/use-legal-config';
import { Trans } from 'react-i18next';

const linkProps = {
  target: '_blank',
  rel: 'noopener noreferrer',
  className: 'whitespace-nowrap underline underline-offset-4 hover:text-primary',
};

export const LegalNotice = () => {
  const { termsOfServiceUrl, privacyPolicyUrl } = useLegalConfig();
  if (!termsOfServiceUrl && !privacyPolicyUrl) {
    return null;
  }

  const noticeKey =
    termsOfServiceUrl && privacyPolicyUrl
      ? 'auth.legalNotice.both'
      : termsOfServiceUrl
        ? 'auth.legalNotice.termsOnly'
        : 'auth.legalNotice.privacyOnly';

  return (
    <p className="mx-auto max-w-[19.5rem] text-balance text-center text-[13px] leading-5 text-muted-foreground">
      <Trans
        i18nKey={noticeKey}
        components={{
          terms: <a href={termsOfServiceUrl} {...linkProps} />,
          privacy: <a href={privacyPolicyUrl} {...linkProps} />,
        }}
      />
    </p>
  );
};
