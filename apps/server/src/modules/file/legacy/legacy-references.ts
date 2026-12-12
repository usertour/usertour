import type { FilePurpose, Prisma } from '@prisma/client';
import type { FileOwner } from '@/modules/file-storage/utils/file-path.util';
import { legacyReference } from '@/modules/file-storage/utils/legacy-path.util';

const PAGE_SIZE = 100;

// Keyset pagination keeps large version/step JSON out of memory between pages.
async function* scanRows<T extends { id: string }>(
  read: (page: { where: { id: { gt?: string } }; orderBy: { id: 'asc' }; take: number }) => Promise<
    T[]
  >,
) {
  let after: string | undefined;
  for (;;) {
    const rows = await read({
      where: { id: { gt: after } },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
    });
    yield* rows;
    if (rows.length < PAGE_SIZE) return;
    after = rows[rows.length - 1].id;
  }
}

export type LegacyEvidence = {
  owners: Map<string, FileOwner>;
  sources: Set<string>;
  purposes: Set<FilePurpose>;
  ambiguous: boolean;
  count: number;
};

type Source =
  | 'User'
  | 'Project'
  | 'Theme'
  | 'Content'
  | 'Version'
  | 'Step'
  | 'VersionOnLocalization';

function* urls(root: unknown, source: Source) {
  const pending: { value: unknown; key: string; purpose?: FilePurpose }[] = [
    { value: root, key: '' },
  ];
  while (pending.length) {
    const { value, key, purpose } = pending.pop()!;
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value)) yield { url: value, purpose };
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const node = value as Record<string, unknown>;
    for (const [field, child] of Object.entries(node)) {
      let slot: FilePurpose | undefined;
      if (source === 'User' && field === 'avatarUrl') slot = 'USER_AVATAR';
      else if (source === 'Project' && field === 'logoUrl') slot = 'PROJECT_LOGO';
      else if (field === 'iconUrl') slot = source === 'Theme' ? 'THEME_IMAGE' : 'ICON';
      else if (
        field === 'logoUrl' ||
        field === 'imageUrl' ||
        (field === 'url' && (node.type === 'image' || key === 'avatar'))
      ) {
        slot = source === 'Theme' ? 'THEME_IMAGE' : 'CONTENT_IMAGE';
      }
      pending.push({ value: child, key: field, purpose: slot });
    }
  }
}

function collectReferences(
  entries: Map<string, LegacyEvidence>,
  base: URL,
  source: Source,
  owner: FileOwner,
  payload: unknown,
  only?: ReadonlySet<string>,
  conflictingOwner = false,
) {
  for (const { url, purpose } of urls(payload, source)) {
    const match = legacyReference(url, base);
    if (!match || (only && !only.has(match.path))) continue;
    const item: LegacyEvidence = entries.get(match.path) ?? {
      owners: new Map(),
      sources: new Set(),
      purposes: new Set(),
      ambiguous: false,
      count: 0,
    };
    item.owners.set(`${owner.type}:${owner.id}`, owner);
    item.sources.add(source);
    item.count++;
    // Unrecognized slots (e.g. a pasted link) can veto deletion but cannot
    // grant ownership. Keep conflicting legacy environment links for review.
    item.ambiguous ||= !purpose || match.ambiguous || conflictingOwner;
    if (purpose) item.purposes.add(purpose);
    entries.set(match.path, item);
  }
}

const contentOwner = { projectId: true, environment: { select: { projectId: true } } } as const;
type ContentOwner = { projectId: string | null; environment: { projectId: string } };

export async function scanReferences(
  db: Prisma.TransactionClient,
  base: URL,
  options: { projectId?: string; only?: ReadonlySet<string> } = {},
) {
  const entries = new Map<string, LegacyEvidence>();
  const { projectId, only } = options;
  const project = (source: Source, id: string, row: unknown, conflict = false) =>
    collectReferences(entries, base, source, { type: 'project', id }, row, only, conflict);
  const content = (source: Source, owner: ContentOwner, row: unknown, localeProjectId?: string) => {
    const id = owner.projectId ?? owner.environment.projectId;
    project(
      source,
      id,
      row,
      id !== owner.environment.projectId || (!!localeProjectId && id !== localeProjectId),
    );
  };

  // No deleted / published / enabled filters. An older version, disabled
  // translation or project in its grace period is still ownership evidence.
  if (!projectId) {
    for await (const row of scanRows((p) =>
      db.user.findMany({ ...p, select: { id: true, avatarUrl: true } }),
    )) {
      collectReferences(entries, base, 'User', { type: 'user', id: row.id }, row, only);
    }
  }
  for await (const row of scanRows((p) =>
    db.project.findMany({
      ...p,
      where: { id: { ...p.where.id, equals: projectId } },
      select: { id: true, logoUrl: true },
    }),
  )) {
    project('Project', row.id, row);
  }
  for await (const row of scanRows((p) =>
    db.theme.findMany({
      ...p,
      where: { ...p.where, projectId },
      select: { id: true, projectId: true, settings: true, variations: true },
    }),
  )) {
    project('Theme', row.projectId, row);
  }
  const scope = projectId ? { OR: [{ projectId }, { environment: { projectId } }] } : undefined;
  for await (const row of scanRows((p) =>
    db.content.findMany({
      ...p,
      where: { ...p.where, ...scope },
      select: { id: true, ...contentOwner, config: true },
    }),
  )) {
    content('Content', row, row);
  }
  const versionScope = scope ? { content: scope } : undefined;
  const version = { select: { content: { select: contentOwner } } };
  for await (const row of scanRows((p) =>
    db.version.findMany({
      ...p,
      where: { ...p.where, ...versionScope },
      select: { id: true, config: true, data: true, content: version.select.content },
    }),
  )) {
    content('Version', row.content, row);
  }
  for await (const row of scanRows((p) =>
    db.step.findMany({
      ...p,
      where: { ...p.where, version: versionScope },
      select: {
        id: true,
        data: true,
        setting: true,
        target: true,
        trigger: true,
        screenshot: true,
        version,
      },
    }),
  )) {
    content('Step', row.version.content, row);
  }
  for await (const row of scanRows((p) =>
    db.versionOnLocalization.findMany({
      ...p,
      where: {
        ...p.where,
        ...(scope && { OR: [{ version: versionScope }, { localization: { projectId } }] }),
      },
      select: {
        id: true,
        localized: true,
        backup: true,
        version,
        localization: { select: { projectId: true } },
      },
    }),
  )) {
    content('VersionOnLocalization', row.version.content, row, row.localization.projectId);
  }
  return entries;
}
