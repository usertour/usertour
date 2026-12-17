import { type ResourceCenterBlock, ResourceCenterBlockType } from '@usertour/types';

/**
 * Merges a sidebar block draft onto the latest persisted block without
 * clobbering canvas-owned fields (`content` on rich-text and sub-page blocks,
 * which `ResourceCenterEmbed` writes directly via `updateBlock`).
 */
export const mergeCommittedBlock = (
  existing: ResourceCenterBlock,
  draft: ResourceCenterBlock,
): ResourceCenterBlock => {
  if (
    (existing.type === ResourceCenterBlockType.RICH_TEXT &&
      draft.type === ResourceCenterBlockType.RICH_TEXT) ||
    (existing.type === ResourceCenterBlockType.SUB_PAGE &&
      draft.type === ResourceCenterBlockType.SUB_PAGE)
  ) {
    return { ...draft, content: existing.content };
  }
  return draft;
};
