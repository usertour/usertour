import type { UploadImageMimeType } from '@usertour/constants';

/** How many leading bytes `sniffImageType` needs to recognize every allowed type. */
export const SNIFF_BYTES = 4096;

const startsWith = (bytes: Buffer, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

// Before the <svg> root an SVG file may only have an XML declaration,
// comments, whitespace and a DOCTYPE without an internal subset (`[...]`, the
// entity-expansion vector).
const SVG_PROLOG_AND_ROOT =
  /^(?:<\?xml\s[^>]*\?>)?(?:\s+|<!--[\s\S]*?-->|<!DOCTYPE\s+svg[^>[]*>)*<svg[\s>/]/;

/**
 * The image type of a file from its leading bytes (at least `SNIFF_BYTES`, or
 * the whole file when smaller), or null when it isn't one of the types
 * uploads accept. Never trusts the file name or the declared type.
 */
export const sniffImageType = (head: Buffer): UploadImageMimeType | null => {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (startsWith(head, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a'))) {
    return 'image/gif';
  }
  if (startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8)) {
    return 'image/webp';
  }
  const text = head.toString('utf8').replace(/^\uFEFF/, '');
  if (SVG_PROLOG_AND_ROOT.test(text)) {
    return 'image/svg+xml';
  }
  return null;
};

const EXTENSIONS: Record<UploadImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

/** File extension of a published object, from its sniffed type. */
export const imageExtension = (mimeType: UploadImageMimeType): string => EXTENSIONS[mimeType];

/** The image type a published object's extension stands for, or null. */
export const imageTypeOfExtension = (extension: string): UploadImageMimeType | null =>
  (Object.entries(EXTENSIONS).find(([, ext]) => ext === extension.toLowerCase())?.[0] as
    | UploadImageMimeType
    | undefined) ?? null;
