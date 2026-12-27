import { useTranslation } from 'react-i18next';
import { useAppContext } from '@/contexts/app-context';
import { AuthCard } from './components/auth-card';
import { LegalNotice } from './components/legal-notice';
import { SignUpForm } from './components/registration-form';

const Registration = () => {
  const { t } = useTranslation('ui');
  const { globalConfigLoading } = useAppContext();
  return (
    <AuthCard title={t('auth.signUp.title')} loading={globalConfigLoading}>
      <SignUpForm />
      <LegalNotice />
    </AuthCard>
  );
};

Registration.displayName = 'Registration';

export { Registration };
