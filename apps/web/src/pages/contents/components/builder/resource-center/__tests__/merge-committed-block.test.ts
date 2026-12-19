import {
  LauncherIconSource,
  type ResourceCenterActionBlock,
  type ResourceCenterRichTextBlock,
  type ResourceCenterSubPageBlock,
  ResourceCenterBlockType,
} from '@usertour/types';

import { mergeCommittedBlock } from '../merge-committed-block';

const contentWithImage = (url: string) =>
  [
    { type: 'image', url, children: [{ text: '' }] },
  ] as unknown as ResourceCenterRichTextBlock['content'];

describe('mergeCommittedBlock', () => {
  it('preserves latest canvas content when committing a rich-text block sidebar draft', () => {
    const existing: ResourceCenterRichTextBlock = {
      id: 'block-rt',
      type: ResourceCenterBlockType.RICH_TEXT,
      content: contentWithImage('https://cdn.example.com/new.png'),
      onlyShowBlock: false,
      onlyShowBlockConditions: [],
    };
    const draft: ResourceCenterRichTextBlock = {
      id: 'block-rt',
      type: ResourceCenterBlockType.RICH_TEXT,
      content: contentWithImage('https://cdn.example.com/old.png'),
      onlyShowBlock: true,
      onlyShowBlockConditions: [],
    };

    const merged = mergeCommittedBlock(existing, draft) as ResourceCenterRichTextBlock;

    expect(merged.onlyShowBlock).toBe(true);
    expect(merged.content).toBe(existing.content);
  });

  it('preserves latest canvas content when committing a sub-page block sidebar draft', () => {
    const existing: ResourceCenterSubPageBlock = {
      id: 'block-sp',
      type: ResourceCenterBlockType.SUB_PAGE,
      name: [{ type: 'paragraph', children: [{ text: 'Old title' }] }],
      iconSource: LauncherIconSource.BUILTIN,
      iconType: 'book-open-line',
      content: contentWithImage('https://cdn.example.com/new.png'),
      onlyShowBlock: false,
      onlyShowBlockConditions: [],
    };
    const draft: ResourceCenterSubPageBlock = {
      id: 'block-sp',
      type: ResourceCenterBlockType.SUB_PAGE,
      name: [{ type: 'paragraph', children: [{ text: 'New title' }] }],
      iconSource: LauncherIconSource.BUILTIN,
      iconType: 'star-line',
      content: contentWithImage('https://cdn.example.com/old.png'),
      onlyShowBlock: true,
      onlyShowBlockConditions: [],
    };

    const merged = mergeCommittedBlock(existing, draft) as ResourceCenterSubPageBlock;

    expect(merged.name).toEqual(draft.name);
    expect(merged.iconType).toBe('star-line');
    expect(merged.onlyShowBlock).toBe(true);
    expect(merged.content).toBe(existing.content);
  });

  it('commits sidebar-only block types as-is', () => {
    const existing: ResourceCenterActionBlock = {
      id: 'block-act',
      type: ResourceCenterBlockType.ACTION,
      name: [{ type: 'paragraph', children: [{ text: 'Old' }] }],
      iconSource: LauncherIconSource.BUILTIN,
      iconType: 'link',
      clickedActions: [],
      onlyShowBlock: false,
      onlyShowBlockConditions: [],
    };
    const draft: ResourceCenterActionBlock = {
      ...existing,
      name: [{ type: 'paragraph', children: [{ text: 'New' }] }],
      onlyShowBlock: true,
    };

    expect(mergeCommittedBlock(existing, draft)).toBe(draft);
  });
});
