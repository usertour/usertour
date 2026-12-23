'use client';

import { BUILDER_Z } from '@usertour/constants';
import { CONTENT_ACTION_CAPABILITIES, cuid } from '@usertour/helpers';
import {
  Button,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  ScrollArea,
  Switch,
} from '@usertour/ui';
import { useAttributeList } from '@/hooks/use-attribute-list';
import { useContentList } from '@/pages/contents/components/builder/hooks/use-content-list';
import { RiArrowLeftSLine } from '@usertour/icons';
import { Conditions, DEFAULT_CONDITION_TYPES } from '@/components/conditions';
import { Actions } from '@/components/editor';
import { useListEventsQuery, useListSegmentsQuery } from '@usertour/data';
import { ChecklistItemType, ContentDataType, RulesCondition, RulesType } from '@usertour/types';
import { useId, useLayoutEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  useEnvironmentId,
  useProjectId,
  useSubViewCommitter,
} from '@/pages/contents/components/builder/core';
import {
  defaultChecklistItem,
  useChecklistEditor,
} from '@/pages/contents/components/builder/checklist/use-checklist-editor';
import { useActionsSaveGate } from '@/pages/contents/components/builder/hooks/use-actions-save-gate';
import { useConditionsSaveGate } from '@/pages/contents/components/builder/hooks/use-conditions-save-gate';
import { useToken } from '@/pages/contents/components/builder/hooks/use-token';
import {
  FloatingSidebarPanel,
  SubViewSaveFooter,
} from '@/pages/contents/components/builder/components/sidebar';

const ChecklistItemHeader = () => {
  const { backToChecklist, setCurrentItem } = useChecklistEditor();
  const { t } = useTranslation();
  return (
    <CardHeader className="flex-none border-b border-border/50 px-5 py-4">
      <CardTitle className="flex flex-row items-center pr-16 text-base font-medium">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            setCurrentItem(null);
            backToChecklist();
          }}
          className="mr-1.5 size-7 shrink-0 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <RiArrowLeftSLine className="h-5 w-5" />
        </Button>
        <span className="truncate">{t('contentBuilder.checklist.item')}</span>
      </CardTitle>
    </CardHeader>
  );
};

const ChecklistItemBody = () => {
  const { currentItem, setCurrentItem } = useChecklistEditor();
  const { attributeList } = useAttributeList();
  const { contents } = useContentList();
  const environmentId = useEnvironmentId();
  const projectId = useProjectId();
  const formPrefix = useId();
  const { token } = useToken();
  const { segmentList } = useListSegmentsQuery(environmentId);
  const { eventList } = useListEventsQuery(projectId);
  const { t } = useTranslation();

  const handleInputChange =
    (field: keyof ChecklistItemType) => (e: React.ChangeEvent<HTMLInputElement> | boolean) => {
      setCurrentItem((prev) =>
        prev
          ? {
              ...prev,
              [field]: typeof e === 'boolean' ? e : e.target.value,
            }
          : null,
      );
    };

  const handleRulesChange =
    (field: 'clickedActions' | 'completeConditions' | 'onlyShowTaskConditions') =>
    (value: RulesCondition[]) => {
      setCurrentItem((prev) =>
        prev
          ? {
              ...prev,
              [field]: value,
            }
          : null,
      );
    };

  return (
    <CardContent className="grow overflow-hidden p-0">
      <ScrollArea className="h-full">
        <div className="flex-col space-y-3 p-4">
          <div className="flex flex-col space-y-2">
            <Label htmlFor={`${formPrefix}-name`}>{t('contentBuilder.checklist.itemName')}</Label>
            <Input
              variant="compact-muted"
              className="bg-surface dark:bg-surface-raised/50 shadow-none"
              id={`${formPrefix}-name`}
              value={currentItem?.name ?? ''}
              placeholder={t('contentBuilder.checklist.none')}
              onChange={handleInputChange('name')}
            />
          </div>
          <div className="flex flex-col space-y-2">
            <Label htmlFor={`${formPrefix}-description`}>
              {t('contentBuilder.checklist.itemDescription')}
            </Label>
            <Input
              variant="compact-muted"
              className="bg-surface dark:bg-surface-raised/50 shadow-none"
              id={`${formPrefix}-description`}
              value={currentItem?.description ?? ''}
              placeholder={t('contentBuilder.checklist.none')}
              onChange={handleInputChange('description')}
            />
          </div>
          <div className="flex flex-col space-y-2">
            <Label>{t('contentBuilder.checklist.whenClicked')}</Label>
            <Actions
              baseZIndex={BUILDER_Z.popover}
              currentStep={undefined}
              filterItems={[...CONTENT_ACTION_CAPABILITIES[ContentDataType.CHECKLIST].actions]}
              currentVersion={undefined}
              onChange={handleRulesChange('clickedActions')}
              conditions={currentItem?.clickedActions ?? []}
              attributes={attributeList}
              contents={contents}
              token={token}
            />
          </div>
          <div className="flex flex-col space-y-2">
            <Label>{t('contentBuilder.checklist.markCompleted')}</Label>
            <Conditions
              onChange={handleRulesChange('completeConditions')}
              conditions={currentItem?.completeConditions ?? []}
              filterItems={[...DEFAULT_CONDITION_TYPES, RulesType.TASK_IS_CLICKED]}
              attributes={attributeList}
              contents={contents}
              segments={segmentList}
              events={eventList}
              token={token}
              baseZIndex={BUILDER_Z.rules}
            />
          </div>
          <div className="flex flex-col space-y-2">
            <div className="flex items-center justify-between space-x-2">
              <Label htmlFor="checklist-item-only-show-task" className="font-normal">
                {t('contentBuilder.checklist.onlyShowTask')}
              </Label>
              <Switch
                id="checklist-item-only-show-task"
                className="data-[state=unchecked]:bg-input"
                checked={currentItem?.onlyShowTask}
                onCheckedChange={handleInputChange('onlyShowTask')}
              />
            </div>
            {currentItem?.onlyShowTask && (
              <Conditions
                onChange={handleRulesChange('onlyShowTaskConditions')}
                conditions={currentItem?.onlyShowTaskConditions ?? []}
                attributes={attributeList}
                contents={contents}
                segments={segmentList}
                events={eventList}
                token={token}
                baseZIndex={BUILDER_Z.rules}
              />
            )}
          </div>
        </div>
      </ScrollArea>
    </CardContent>
  );
};

const ChecklistItemFooter = () => {
  const { commitCurrentItem, saveCurrentItem, currentItem, isLoading } = useChecklistEditor();
  const conditionsGate = useConditionsSaveGate();
  const actionsGate = useActionsSaveGate();
  const validate = () => {
    // Conditions and actions are validated by different schema registries —
    // routing actions through the conditions gate (as the v1 wiring did)
    // silently no-ops because no condition schema matches an action type.
    if (!conditionsGate(currentItem?.completeConditions, currentItem?.onlyShowTaskConditions)) {
      return false;
    }
    if (!actionsGate(currentItem?.clickedActions)) {
      return false;
    }
    return true;
  };
  useSubViewCommitter({
    draft: currentItem,
    resetKey: currentItem?.id,
    commit: () => {
      if (!validate()) return false;
      commitCurrentItem();
      return true;
    },
  });
  const handleSave = () => {
    if (!validate()) {
      return;
    }
    saveCurrentItem();
  };
  return <SubViewSaveFooter isLoading={isLoading} onSave={handleSave} />;
};

export const ChecklistItem = () => {
  const { itemId } = useParams();
  const { data, setCurrentItem } = useChecklistEditor();
  const existing = itemId ? data.items.find((it) => it.id === itemId) : undefined;
  // Seed the currentItem draft from the route when the sub-view mounts (covers
  // nav, deep-link and refresh):
  //   item/new       → a fresh default draft (lands in the array only on save)
  //   item/:itemId   → a clone of the existing item
  // Clone so the buffer is independent — edits never mutate currentVersion
  // until save.
  useLayoutEffect(() => {
    if (!itemId) {
      setCurrentItem({ ...defaultChecklistItem, id: cuid() } as ChecklistItemType);
      return;
    }
    setCurrentItem(existing ? (JSON.parse(JSON.stringify(existing)) as ChecklistItemType) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
  // Deleted / stale item id — bounce back to the checklist instead of a blank
  // editor.
  if (itemId && !existing) {
    return <Navigate to=".." replace />;
  }
  return (
    <FloatingSidebarPanel width={320}>
      <ChecklistItemHeader />
      <ChecklistItemBody />
      <ChecklistItemFooter />
    </FloatingSidebarPanel>
  );
};

ChecklistItem.displayName = 'ChecklistItem';
