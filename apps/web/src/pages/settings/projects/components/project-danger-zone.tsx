import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Separator } from '@usertour/ui';
import { useAppContext } from '@/contexts/app-context';
import { ProjectDeleteDialog } from './project-delete-dialog';

/** OWNER-only card at the bottom of the project settings page. */
export const ProjectDangerZone = () => {
  const { project } = useAppContext();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Bumped on every opening so the dialog remounts with a fresh preflight.
  const [attempt, setAttempt] = useState(0);

  if (!project?.id) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div className="flex h-10 flex-row items-center">
        <h3 className="text-xl font-medium tracking-tight">
          {t('settings.project.delete.sectionTitle')}
        </h3>
      </div>
      <Separator />
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="text-sm font-medium">{t('settings.project.delete.title')}</div>
          <p className="text-sm text-muted-foreground">
            {t('settings.project.delete.description')}
          </p>
        </div>
        <Button
          variant="outline"
          className="shrink-0 text-destructive hover:text-destructive"
          onClick={() => {
            setAttempt((n) => n + 1);
            setOpen(true);
          }}
        >
          {t('settings.project.delete.button')}
        </Button>
      </div>
      <ProjectDeleteDialog
        key={attempt}
        projectId={project.id}
        projectName={project.name ?? ''}
        open={open}
        onOpenChange={setOpen}
      />
    </div>
  );
};

ProjectDangerZone.displayName = 'ProjectDangerZone';
