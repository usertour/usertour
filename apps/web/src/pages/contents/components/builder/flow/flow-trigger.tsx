'use client';

import { Button, CardContent, CardHeader, CardTitle, ScrollArea } from '@usertour/ui';
import { useContentList } from '@/pages/contents/components/builder/hooks/use-content-list';
import { RiAddCircleLine, RiArrowLeftSLine, SpinnerIcon } from '@usertour/icons';
import { useTranslation } from 'react-i18next';
import { hasError } from '@usertour/helpers';
import { validateActions } from '@/components/editor';
import { AttributeBizTypes, Attribute, RulesCondition } from '@usertour/types';
import { cuid } from '@usertour/helpers';
import { useCallback, useEffect } from 'react';
import { ContentTrigger } from '@/pages/contents/components/builder/components/content-trigger';
import {
  useBuilderStore,
  useProjectId,
  useSubViewCommitter,
} from '@/pages/contents/components/builder/core';
import {
  TriggerProvider,
  useTriggerContext,
} from '@/pages/contents/components/builder/flow/trigger-context';
import { useFlowEditor } from '@/pages/contents/components/builder/flow/use-flow-editor';
import { useSeedStepFromRoute } from '@/pages/contents/components/builder/flow/use-seed-step-from-route';
import { useToken } from '@/pages/contents/components/builder/hooks/use-token';
import { useListAttributesQuery } from '@usertour/data';
import { SubViewSaveFooter } from '@/pages/contents/components/builder/components/sidebar';

const FlowBuilderTriggerHeader = () => {
  const currentContent = useBuilderStore((state) => state.currentContent);
  const { currentStep, currentIndex, exitToFlow } = useFlowEditor();

  return (
    <CardHeader className="flex-none space-y-2 border-b border-border/50 px-5 py-4">
      <CardTitle className="truncate pr-16 text-sm font-medium">{currentContent?.name}</CardTitle>
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon"
          onClick={exitToFlow}
          className="mr-1.5 size-7 shrink-0 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <RiArrowLeftSLine className="h-5 w-5" />
        </Button>
        <div className="grow truncate text-sm font-medium leading-8">
          {currentIndex + 1}. {currentStep?.name}
        </div>
      </div>
    </CardHeader>
  );
};

const FlowBuilderTriggerBody = (props: { attributes: Attribute[]; loading: boolean }) => {
  const { attributes, loading } = props;
  const currentVersion = useBuilderStore((state) => state.currentVersion);
  const currentContent = useBuilderStore((state) => state.currentContent);
  const { currentStep, updateCurrentStep, createNewStep } = useFlowEditor();

  const { contents } = useContentList();
  const { showError, setShowError } = useTriggerContext();
  const { token } = useToken();
  const { t } = useTranslation();
  const emptyTrigger = { conditions: [], actions: [] };

  useEffect(() => {
    setShowError(false);
  }, []);

  const handleOnActionsChange = (actions: RulesCondition[], index: number) => {
    setShowError(false);
    updateCurrentStep((step) => {
      const triggers = step.trigger ?? [];
      const nextTrigger = triggers[index]
        ? triggers.map((item, i) => (i === index ? { ...item, actions: [...actions] } : item))
        : [{ actions: [...actions], conditions: [], id: cuid() }];
      return { ...step, trigger: nextTrigger };
    });
  };

  const handleOnConditonsChange = (conditions: RulesCondition[], index: number) => {
    setShowError(false);
    updateCurrentStep((step) => {
      const triggers = step.trigger ?? [];
      const nextTrigger = triggers[index]
        ? triggers.map((item, i) => (i === index ? { ...item, conditions: [...conditions] } : item))
        : [{ conditions: [...conditions], actions: [], id: cuid() }];
      return { ...step, trigger: nextTrigger };
    });
  };

  const handleOnWaitChange = (wait: number, index: number) => {
    setShowError(false);
    updateCurrentStep((step) => {
      const triggers = step.trigger ?? [];
      const nextTrigger = triggers[index]
        ? triggers.map((item, i) => (i === index ? { ...item, wait } : item))
        : [{ conditions: [], actions: [], wait, id: cuid() }];
      return { ...step, trigger: nextTrigger };
    });
  };

  const handleOnClick = () => {
    updateCurrentStep((step) => {
      if (!step.trigger) {
        return { ...step, trigger: [{ ...emptyTrigger, id: cuid() }] };
      }
      return { ...step, trigger: [...step.trigger, { ...emptyTrigger, id: cuid() }] };
    });
  };

  const handleOnDelete = (index: number) => {
    updateCurrentStep((step) => {
      if (step.trigger) {
        const _trigger = [...step.trigger];
        _trigger.splice(index, 1);
        return { ...step, trigger: _trigger };
      }
      return step;
    });
  };

  return (
    <CardContent className="grow overflow-hidden p-0">
      <ScrollArea className="h-full ">
        <div className="flex-col space-y-3 p-4">
          <h1 className="text-sm">{t('contentBuilder.flow.triggers')}</h1>
          {loading && (
            <div className="flex justify-center items-center h-full">
              <SpinnerIcon className="mr-2 h-4 w-4 animate-spin" />
            </div>
          )}
          {!loading &&
            currentStep?.trigger?.map((trigger, index) => (
              <ContentTrigger
                key={trigger.id ?? index}
                showError={showError}
                attributeList={attributes}
                contents={contents}
                onActionsChange={(actions) => {
                  handleOnActionsChange(actions, index);
                }}
                onConditonsChange={(conditions) => {
                  handleOnConditonsChange(conditions, index);
                }}
                onDelete={() => {
                  handleOnDelete(index);
                }}
                currentVersion={currentVersion}
                createStep={createNewStep}
                currentStep={currentStep}
                currentContent={currentContent}
                conditions={trigger.conditions}
                actions={trigger.actions}
                token={token}
                wait={trigger.wait ?? 0}
                onWaitChange={(wait) => {
                  handleOnWaitChange(wait, index);
                }}
              />
            ))}
          <Button
            variant="ghost"
            onClick={handleOnClick}
            className="h-9 w-full rounded-lg border border-dashed border-border text-muted-foreground hover:border-primary hover:bg-accent/50 hover:text-primary"
          >
            <RiAddCircleLine className="mr-2 size-4 opacity-70" />
            {t('contentBuilder.flow.addTrigger')}
          </Button>
        </div>
      </ScrollArea>
    </CardContent>
  );
};

const FlowBuilderTriggerFooter = (props: { attributes: Attribute[] }) => {
  const { attributes } = props;
  const currentVersion = useBuilderStore((state) => state.currentVersion);
  const setCurrentVersion = useBuilderStore((state) => state.setCurrentVersion);
  const { currentStep, exitToFlow } = useFlowEditor();
  const { setShowError } = useTriggerContext();

  // Commit the edited trigger into the currentVersion draft without navigating;
  // shared by the Save button and BuilderLeaveGuard's Save & Leave.
  const commitTrigger = useCallback((): boolean => {
    setShowError(false);
    // Don't gate on currentStep.id — a not-yet-saved new step has a cvid but
    // no server id yet (auto-save backfills it). Requiring id here silently
    // dropped triggers added to a fresh step during the auto-save round-trip /
    // error window. Commit into the draft by cvid, same as flow-detail.
    if (!currentStep || !currentStep.trigger || !attributes) {
      return false;
    }
    for (let index = 0; index < currentStep.trigger.length; index++) {
      const { actions, conditions } = currentStep.trigger[index];
      const actionFailures = validateActions(actions, {
        attributes,
        currentVersion,
        currentStep,
      });
      if (hasError(conditions, attributes)) {
        return false;
      }
      // Incomplete actions: signal the outer ContentError so the trigger
      // card lights up red and the tooltip surfaces a reason — otherwise
      // Save would silent-return with no visible cue.
      if (actionFailures.length > 0) {
        setShowError(true);
        return false;
      }
      if (conditions.length === 0 || actions.length === 0) {
        setShowError(true);
        return false;
      }
    }
    const { trigger, cvid } = currentStep;
    setCurrentVersion((prev) => {
      if (!prev) {
        return prev;
      }
      const steps = prev.steps ?? [];
      return {
        ...prev,
        steps: steps.map((existing) =>
          existing.cvid === cvid ? { ...existing, trigger } : existing,
        ),
      };
    });
    return true;
  }, [currentStep, attributes, currentVersion, setShowError, setCurrentVersion]);

  useSubViewCommitter({
    // Normalize an empty/null trigger on a loaded step to `[]` so adding the
    // first trigger isn't mistaken for initial seeding and marks the view dirty.
    draft: currentStep ? (currentStep.trigger ?? []) : null,
    resetKey: currentStep?.cvid,
    commit: commitTrigger,
  });

  const handleSave = useCallback(() => {
    if (commitTrigger()) {
      exitToFlow();
    }
  }, [commitTrigger, exitToFlow]);

  return <SubViewSaveFooter onSave={handleSave} />;
};

// Trigger-editing content. The floating panel chrome is provided by the
// persistent shell (in the flow router); this is just what goes inside it.
export const FlowBuilderTrigger = () => {
  useSeedStepFromRoute();
  const projectId = useProjectId();

  const { attributes, loading } = useListAttributesQuery(projectId, AttributeBizTypes.Nil);

  return (
    <TriggerProvider>
      <FlowBuilderTriggerHeader />
      <FlowBuilderTriggerBody attributes={attributes ?? []} loading={loading} />
      <FlowBuilderTriggerFooter attributes={attributes ?? []} />
    </TriggerProvider>
  );
};

FlowBuilderTrigger.displayName = 'FlowBuilderTrigger';
