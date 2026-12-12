import { ParamsError } from '@/modules/common/errors/errors';

export type FileOwner = { type: 'project' | 'user'; id: string };

const validId = (id: string) => {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new ParamsError();
  }
  return id;
};

// Keep the trailing slash even when listing or deleting a whole owner.
export const ownerPrefix = (owner: FileOwner, temporary = false) => {
  if (owner.type !== 'project' && owner.type !== 'user') {
    throw new ParamsError();
  }
  return `${temporary ? 'temporary/' : ''}${owner.type}s/${validId(owner.id)}/`;
};

export const filePrefix = (owner: FileOwner, fileId: string, temporary = false) =>
  `${ownerPrefix(owner, temporary)}${validId(fileId)}/`;

export const uploadKey = (owner: FileOwner, fileId: string) =>
  `${filePrefix(owner, fileId, true)}upload`;

export const finalKey = (owner: FileOwner, fileId: string, leaf: string) => {
  if (typeof leaf !== 'string' || !/^[a-zA-Z0-9_-]+(\.[a-zA-Z0-9]+)?$/.test(leaf)) {
    throw new ParamsError();
  }
  return `${filePrefix(owner, fileId)}${leaf}`;
};
