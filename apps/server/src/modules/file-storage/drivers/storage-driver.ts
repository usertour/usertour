export type FileMetadata = {
  size: number;
  contentType?: string;
  etag: string;
};

// The abstract class also serves as the Nest injection token.
export abstract class StorageDriver {
  abstract signUpload(key: string, expiresIn: number, size?: number): Promise<string>;
  abstract stat(key: string): Promise<FileMetadata>;
  abstract read(key: string, etag: string, maxBytes: number): Promise<Uint8Array>;
  abstract copy(source: string, target: string, etag: string, mimeType: string): Promise<void>;
  abstract list(prefix: string): AsyncIterable<string[]>;
  abstract deleteFile(key: string): Promise<void>;
  abstract deleteLegacyFile(key: string, etag: string): Promise<void>;
  abstract deleteFolder(prefix: string): Promise<void>;
}
