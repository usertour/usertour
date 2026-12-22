import type { StoredObjectInfo } from './stored-object-info.type';

export type StoredObject = StoredObjectInfo & {
  /** The bytes read: the whole object, or only the requested range. */
  body: Buffer;
};
