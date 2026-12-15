/**
 * Embed blocks store an oEmbed payload whose `html` is rendered by the widget,
 * both in the builder (dashboard origin) and by the SDK (customer origin).
 * Step data is client-supplied JSON, so that html is untrusted: anyone who can
 * edit content could otherwise store `<img onerror=...>` and run script in an
 * admin's dashboard session (GHSA-7p7x-2rqj-r7jv).
 *
 * The providers in the registry (YouTube, Vimeo, Loom, ...) answer with one
 * `<iframe>`, so the payload is reduced to exactly that: the first iframe
 * whose src is http(s), carrying only an allowlist of inert attributes and
 * allowlisted policy values. The widget renders the result as a React element
 * (no innerHTML); the server stores the same reduction re-serialized, so both
 * read the same rules.
 */

/** The parts of an oEmbed iframe that are kept. Everything else is dropped. */
export interface SafeEmbedIframe {
  src: string;
  width?: string;
  height?: string;
  allow?: string;
  allowFullScreen?: boolean;
  frameBorder?: string;
  referrerPolicy?: string;
  title?: string;
}

/** `DOMParser` in a browser; `new JSDOM('').window.DOMParser` on the server. */
export interface EmbedHtmlParser {
  parseFromString(source: string, type: 'text/html'): Document;
}

const SAFE_PROTOCOLS = new Set(['http:', 'https:']);
// biome-ignore lint/suspicious/noControlCharactersInRegex: Explicitly reject ASCII control characters in URLs
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Positive integer pixels only: keeps rebuilt markup compatible with legacy SDK regex rewrites. */
export const EMBED_NUMERIC_DIMENSION = /^[1-9]\d*$/;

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

/** Valid HTML `referrerpolicy` values for embedded iframes. */
export const ALLOWED_EMBED_REFERRER_POLICIES: ReadonlySet<string> = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

const ALLOWED_FRAME_BORDERS = new Set(['0', '1']);

/**
 * The url as an absolute http(s) url, or null. Protocol-relative urls
 * (`//player.example.com/...`, still answered by some providers) are read as
 * https. Anything else — `javascript:`, `data:`, control chars, relative paths —
 * is refused.
 */
export const toSafeEmbedUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) {
    return null;
  }
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const url = new URL(candidate);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

/**
 * Keeps only allowlisted media Permissions-Policy directives without ever
 * broadening them:
 * - Bare `<feature>` / `<feature> 'src'` / `<feature> *` -> `<feature>` (`'src'`).
 * - `<feature> 'none'` (or an explicit allowlist that does not grant `'src'` /
 *   `'*'`, such as `'self'` or another origin) -> `<feature> 'none'`, so
 *   explicit denials are never widened to `'src'` or re-enabled by defaults.
 * - Sensitive directives (`camera`, `microphone`, `geolocation`, `payment`, ...)
 *   are dropped. Duplicate directives follow first-wins per spec.
 */
export const sanitizeEmbedAllow = (raw: string | null | undefined): string | undefined => {
  if (!raw) {
    return undefined;
  }
  const directives = new Map<string, string>();
  for (const part of raw.split(';')) {
    const tokens = part.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const feature = tokens[0];
    if (!feature || !ALLOWED_EMBED_ALLOW_FEATURES.has(feature) || directives.has(feature)) {
      continue;
    }
    const targets = tokens.slice(1);
    if (targets.length === 0) {
      directives.set(feature, feature);
    } else if (targets.includes("'none'")) {
      directives.set(feature, `${feature} 'none'`);
    } else if (targets.includes("'src'") || targets.includes('*')) {
      directives.set(feature, feature);
    } else {
      directives.set(feature, `${feature} 'none'`);
    }
  }
  return directives.size > 0 ? [...directives.values()].join('; ') : undefined;
};

/**
 * Whether every directive in an `allow` attribute is already a canonical safe
 * media directive (`<feature>` or `<feature> 'none'`, with no sensitive
 * features, wildcards, or extra origins).
 */
export const isSafeEmbedAllowValue = (raw: string | null | undefined): boolean => {
  if (!raw) {
    return true;
  }
  const parts = raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.every((part) => {
    const tokens = part.toLowerCase().split(/\s+/);
    if (!ALLOWED_EMBED_ALLOW_FEATURES.has(tokens[0])) {
      return false;
    }
    return tokens.length === 1 || (tokens.length === 2 && tokens[1] === "'none'");
  });
};

export const sanitizeEmbedReferrerPolicy = (raw: string | null | undefined): string | undefined => {
  if (!raw) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  return ALLOWED_EMBED_REFERRER_POLICIES.has(normalized) ? normalized : undefined;
};

export const sanitizeEmbedFrameBorder = (raw: string | null | undefined): string | undefined => {
  if (!raw) {
    return undefined;
  }
  const normalized = raw.trim();
  return ALLOWED_FRAME_BORDERS.has(normalized) ? normalized : undefined;
};

const textAttribute = (element: Element, name: string): string | undefined => {
  const value = element.getAttribute(name)?.trim();
  return value ? value : undefined;
};

const numericDimensionAttribute = (element: Element, name: string): string | undefined => {
  const value = element.getAttribute(name)?.trim();
  return value && EMBED_NUMERIC_DIMENSION.test(value) ? value : undefined;
};

/**
 * Reduce oEmbed html to its first http(s) iframe, or null when it has none.
 * Scripts, event handlers, `srcdoc`, styles, sensitive `allow` directives, and
 * every other element are gone: the result is rebuilt from allowlisted fields,
 * never passed through.
 */
export const extractSafeEmbedIframe = (
  html: unknown,
  parser: EmbedHtmlParser,
): SafeEmbedIframe | null => {
  if (typeof html !== 'string' || !html) {
    return null;
  }
  const iframe = parser.parseFromString(html, 'text/html').querySelector('iframe');
  if (!iframe) {
    return null;
  }
  const src = toSafeEmbedUrl(iframe.getAttribute('src'));
  if (!src) {
    return null;
  }
  const result: SafeEmbedIframe = { src };
  const optional: Omit<SafeEmbedIframe, 'src' | 'allowFullScreen'> = {
    width: numericDimensionAttribute(iframe, 'width'),
    height: numericDimensionAttribute(iframe, 'height'),
    allow: sanitizeEmbedAllow(iframe.getAttribute('allow')),
    frameBorder: sanitizeEmbedFrameBorder(iframe.getAttribute('frameborder')),
    referrerPolicy: sanitizeEmbedReferrerPolicy(iframe.getAttribute('referrerpolicy')),
    title: textAttribute(iframe, 'title'),
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      result[key as keyof typeof optional] = value;
    }
  }
  if (
    iframe.hasAttribute('allowfullscreen') &&
    iframe.getAttribute('allowfullscreen')?.trim().toLowerCase() !== 'false'
  ) {
    result.allowFullScreen = true;
  }
  return result;
};

const escapeAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Serialize a reduced iframe back to html, every value attribute-escaped. */
export const renderSafeEmbedIframe = (iframe: SafeEmbedIframe): string => {
  const attributes: Array<[string, string | undefined]> = [
    ['src', iframe.src],
    ['width', iframe.width],
    ['height', iframe.height],
    ['allow', iframe.allow],
    ['frameborder', iframe.frameBorder],
    ['referrerpolicy', iframe.referrerPolicy],
    ['title', iframe.title],
  ];
  const parts = attributes
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([name, value]) => `${name}="${escapeAttribute(value)}"`);
  if (iframe.allowFullScreen) {
    parts.push('allowfullscreen');
  }
  return `<iframe ${parts.join(' ')}></iframe>`;
};

/** Reduce untrusted oEmbed html to a safe single-iframe string, or null. */
export const sanitizeEmbedHtml = (html: unknown, parser: EmbedHtmlParser): string | null => {
  const iframe = extractSafeEmbedIframe(html, parser);
  return iframe ? renderSafeEmbedIframe(iframe) : null;
};
