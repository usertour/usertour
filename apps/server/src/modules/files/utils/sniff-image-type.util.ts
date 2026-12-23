import type { UploadImageMimeType } from '@usertour/constants';

/** How many leading bytes `sniffImageType` needs to recognize every allowed type. */
export const SNIFF_BYTES = 4096;

const startsWith = (bytes: Buffer, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

const isWhitespace = (text: string, index: number) => index < text.length && /\s/.test(text[index]);

/**
 * Recognizes an SVG prolog and root in linear time (no backtracking regex):
 * optional XML declaration, then any sequence of whitespace, comments and
 * DOCTYPE declarations without an internal subset (`[...]`, the
 * entity-expansion vector), followed by `<svg` and whitespace, `>` or `/`.
 */
const hasSvgPrologAndRoot = (text: string): boolean => {
  let i = 0;
  if (text.startsWith('<?xml', i) && isWhitespace(text, i + 5)) {
    const end = text.indexOf('?>', i + 6);
    if (end === -1) {
      return false;
    }
    const gt = text.indexOf('>', i + 6);
    if (gt < end) {
      return false;
    }
    i = end + 2;
  }
  while (i < text.length) {
    if (isWhitespace(text, i)) {
      i += 1;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end === -1) {
        return false;
      }
      i = end + 3;
      continue;
    }
    if (text.startsWith('<!DOCTYPE', i) && isWhitespace(text, i + 9)) {
      let j = i + 10;
      while (isWhitespace(text, j)) {
        j += 1;
      }
      if (!text.startsWith('svg', j)) {
        return false;
      }
      const gt = text.indexOf('>', j + 3);
      if (gt === -1 || (j + 3 !== gt && !isWhitespace(text, j + 3))) {
        return false;
      }
      const bracket = text.indexOf('[', j + 3);
      if (bracket !== -1 && bracket < gt) {
        return false;
      }
      i = gt + 1;
      continue;
    }
    break;
  }
  if (!text.startsWith('<svg', i)) {
    return false;
  }
  const next = text[i + 4];
  return next === '>' || next === '/' || isWhitespace(text, i + 4);
};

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
  if (hasSvgPrologAndRoot(text)) {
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
