import type { LauncherData } from '@usertour/types';

/**
 * Applies only the sidebar-owned fields from a Launcher tooltip draft onto the
 * latest tooltip data, preserving canvas-owned fields like `content`.
 */
export const mergeLauncherTooltipDraft = (
  latest: LauncherData['tooltip'],
  draft: LauncherData['tooltip'],
): LauncherData['tooltip'] => ({
  ...latest,
  reference: draft.reference,
  width: draft.width,
  alignment: draft.alignment,
  settings: draft.settings,
});
