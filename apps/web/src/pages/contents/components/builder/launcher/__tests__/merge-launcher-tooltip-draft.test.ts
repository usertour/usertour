import { type LauncherData, LauncherPositionType } from '@usertour/types';

import { mergeLauncherTooltipDraft } from '../merge-launcher-tooltip-draft';

const makeTooltip = (
  overrides: Partial<LauncherData['tooltip']> = {},
): LauncherData['tooltip'] => ({
  reference: LauncherPositionType.LAUNCHER,
  element: undefined,
  alignment: {
    side: 'top',
    align: 'center',
    alignType: 'auto',
    sideOffset: 8,
    alignOffset: 0,
  },
  width: 300,
  settings: {
    dismissAfterFirstActivation: false,
    keepTooltipOpenWhenHovered: true,
    hideLauncherWhenTooltipIsDisplayed: false,
  },
  content: [{ type: 'image', url: 'https://cdn.example.com/old.png', children: [{ text: '' }] }],
  ...overrides,
});

describe('mergeLauncherTooltipDraft', () => {
  it('commits sidebar fields while preserving newer canvas content', () => {
    const newContent = [
      { type: 'image', url: 'https://cdn.example.com/new.png', children: [{ text: '' }] },
    ];
    const latest = makeTooltip({ content: newContent });
    const draft = makeTooltip({
      reference: LauncherPositionType.TARGET,
      width: 420,
      alignment: {
        side: 'bottom',
        align: 'start',
        alignType: 'fixed',
        sideOffset: 12,
        alignOffset: 4,
      },
      settings: {
        dismissAfterFirstActivation: true,
        keepTooltipOpenWhenHovered: false,
        hideLauncherWhenTooltipIsDisplayed: true,
      },
      // Stale content from when the sub-view mounted
      content: [
        { type: 'image', url: 'https://cdn.example.com/old.png', children: [{ text: '' }] },
      ],
    });

    const merged = mergeLauncherTooltipDraft(latest, draft);

    expect(merged.width).toBe(420);
    expect(merged.reference).toBe(LauncherPositionType.TARGET);
    expect(merged.alignment.side).toBe('bottom');
    expect(merged.settings.dismissAfterFirstActivation).toBe(true);
    expect(merged.content).toBe(newContent);
  });
});
