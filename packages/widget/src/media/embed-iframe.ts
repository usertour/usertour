import type { HTMLAttributeReferrerPolicy } from 'react';

export const DEFAULT_EMBED_ALLOW =
  'accelerometer; autoplay; fullscreen; encrypted-media; gyroscope; picture-in-picture';

/** Permissions-Policy features safe to grant to embedded media iframes. */
export const ALLOWED_EMBED_ALLOW_FEATURES: ReadonlySet<string> = new Set([
  'accelerometer',
  'autoplay',
  'clipboard-write',
  'encrypted-media',
  'fullscreen',
  'gyroscope',
  'picture-in-picture',
  'web-share',
]);

const ALLOWED_EMBED_REFERRER_POLICIES: ReadonlySet<HTMLAttributeReferrerPolicy> = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

export interface SafeEmbedIframeProps {
  src: string;
  title?: string;
  allow?: string;
  allowFullScreen?: boolean;
  referrerPolicy?: HTMLAttributeReferrerPolicy;
}

export interface EmbedIframeElementLike {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

export interface EmbedHtmlDocumentLike {
  querySelector(selector: 'iframe'): EmbedIframeElementLike | null;
}

export interface EmbedDomParserLike {
  parseFromString(text: string, type: 'text/html'): EmbedHtmlDocumentLike;
}

export type EmbedDomParserConstructor = new () => EmbedDomParserLike;

// biome-ignore lint/suspicious/noControlCharactersInRegex: Explicitly reject ASCII control characters in URLs
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Validates and normalizes a URL for iframe `src`.
 * Only explicit `http:` and `https:` URLs pass; `javascript:`, `data:`,
 * `blob:`, protocol-relative, and relative URLs are rejected.
 */
export const normalizeSafeEmbedUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
};

/**
 * Keeps only allowlisted media Permissions-Policy feature names, stripping
 * sensitive directives (`camera`, `microphone`, `geolocation`, `payment`, ...)
 * and any extra origin lists / wildcards.
 */
export const sanitizeEmbedAllow = (raw: string | null | undefined): string | undefined => {
  if (!raw) {
    return undefined;
  }
  const features = new Set<string>();
  for (const part of raw.split(';')) {
    const token = part.trim().split(/\s+/)[0]?.toLowerCase();
    if (token && ALLOWED_EMBED_ALLOW_FEATURES.has(token)) {
      features.add(token);
    }
  }
  return features.size > 0 ? [...features].join('; ') : undefined;
};

export const sanitizeEmbedReferrerPolicy = (
  raw: string | null | undefined,
): HTMLAttributeReferrerPolicy | undefined => {
  if (!raw) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase() as HTMLAttributeReferrerPolicy;
  return ALLOWED_EMBED_REFERRER_POLICIES.has(normalized) ? normalized : undefined;
};

/** Extracts strictly allowlisted iframe props from a parsed `<iframe>` element. */
export const extractSafeEmbedIframe = (
  element: EmbedIframeElementLike | null | undefined,
): SafeEmbedIframeProps | null => {
  if (!element) {
    return null;
  }
  const src = normalizeSafeEmbedUrl(element.getAttribute('src'));
  if (!src) {
    return null;
  }
  const title = element.getAttribute('title')?.trim() || undefined;
  const allow = sanitizeEmbedAllow(element.getAttribute('allow'));
  const allowFullScreen =
    element.hasAttribute('allowfullscreen') &&
    element.getAttribute('allowfullscreen')?.trim().toLowerCase() !== 'false'
      ? true
      : undefined;
  const referrerPolicy = sanitizeEmbedReferrerPolicy(element.getAttribute('referrerpolicy'));

  return {
    src,
    ...(title !== undefined ? { title } : {}),
    ...(allow !== undefined ? { allow } : {}),
    ...(allowFullScreen !== undefined ? { allowFullScreen } : {}),
    ...(referrerPolicy !== undefined ? { referrerPolicy } : {}),
  };
};

/**
 * Parses untrusted `oembed.html` using an inert HTML parser (`DOMParser`) and
 * extracts safe props for the first `<iframe>` with an `http(s)` `src`.
 * All other elements (`<script>`, `<img>`, `<svg>`, ...), event handlers, and
 * dangerous attributes (`srcdoc`, `style`, etc.) are discarded.
 */
export const parseSafeEmbedIframe = (
  html: unknown,
  Parser: EmbedDomParserConstructor | undefined = typeof DOMParser !== 'undefined'
    ? DOMParser
    : undefined,
): SafeEmbedIframeProps | null => {
  if (typeof html !== 'string' || !html.trim() || !Parser) {
    return null;
  }
  const doc = new Parser().parseFromString(html, 'text/html');
  return extractSafeEmbedIframe(doc.querySelector('iframe'));
};
