import { SettingsCard, SettingsCardStack } from '@usertour/ui';
import { Capability } from '@usertour/types';
import { useAppContext } from '@/contexts/app-context';
import { ProjectDangerZone } from './components/project-danger-zone';
import { ProjectGeneralForm } from './components/project-general-form';

export const SettingsProjectDetail = () => {
  const { can, globalConfig } = useAppContext();

  return (
    <SettingsCardStack>
      <SettingsCard>
        <ProjectGeneralForm />
      </SettingsCard>
      {can(Capability.ProjectDelete) && globalConfig?.projectDeletionEnabled && (
        <SettingsCard>
          <ProjectDangerZone />
        </SettingsCard>
      )}
    </SettingsCardStack>
  );
};

SettingsProjectDetail.displayName = 'SettingsProjectDetail';
