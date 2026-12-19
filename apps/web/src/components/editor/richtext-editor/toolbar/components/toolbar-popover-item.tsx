'use client';

import { EDITOR_RICH_TOOLBAR_MORE } from '@usertour/constants';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@usertour/ui';
import { cn } from '@usertour/tailwind';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { usePopperEditorContext } from '../../editor';
import {
  TOOLBAR_BUTTON_ACTIVE,
  TOOLBAR_BUTTON_BASE,
  TOOLBAR_BUTTON_INACTIVE,
} from '../toolbar.styles';
import type { ToolbarPopoverItemProps } from '../toolbar.types';

/**
 * Base toolbar popover item component with tooltip support
 * Used for toolbar buttons that open a popover (like color picker)
 * Provides consistent styling and accessibility features
 */
export const ToolbarPopoverItem = memo(
  ({
    tooltip,
    ariaLabel,
    open,
    onOpenChange,
    children,
    popoverContent,
    popoverZIndex,
  }: ToolbarPopoverItemProps) => {
    const { zIndex } = usePopperEditorContext();
    const { t } = useTranslation();

    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger
              className={cn(
                TOOLBAR_BUTTON_BASE,
                open ? TOOLBAR_BUTTON_ACTIVE : TOOLBAR_BUTTON_INACTIVE,
              )}
              aria-label={t(ariaLabel)}
            >
              {children}
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent
            className="max-w-xs"
            usePortal
            style={{ zIndex: zIndex + EDITOR_RICH_TOOLBAR_MORE }}
          >
            <p>{t(tooltip)}</p>
          </TooltipContent>
        </Tooltip>
        <PopoverContent
          data-toolbar-popover=""
          sideOffset={5}
          collisionPadding={8}
          className="w-auto rounded-xl p-0"
          // Keep toolbar-level selection guards and arrow navigation out of the portaled form.
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') event.stopPropagation();
          }}
          style={popoverZIndex ? { zIndex: popoverZIndex } : undefined}
        >
          {popoverContent}
        </PopoverContent>
      </Popover>
    );
  },
);

ToolbarPopoverItem.displayName = 'ToolbarPopoverItem';
