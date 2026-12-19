import type { Readable } from 'node:stream';

import type { StoredObjectInfo } from './stored-object-info.type';

export type StoredObjectStream = StoredObjectInfo & {
  body: Readable;
};
