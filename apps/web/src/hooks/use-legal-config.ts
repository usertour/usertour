import { useAppContext } from '@/contexts/app-context';

export const useLegalConfig = () => {
  const { globalConfig } = useAppContext();
  return {
    termsOfServiceUrl: globalConfig?.termsOfServiceUrl,
    privacyPolicyUrl: globalConfig?.privacyPolicyUrl,
  };
};
