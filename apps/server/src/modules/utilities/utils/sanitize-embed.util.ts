import { JSDOM } from 'jsdom';

// biome-ignore lint/suspicious/noControlCharactersInRegex: Explicitly reject ASCII control characters in URLs
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const POSITIVE_INT = /^[1-9]\d*$/;
const DEFAULT_IFRAME_WIDTH = '640';
const DEFAULT_IFRAME_HEIGHT = '360';

/** Permissions-Policy features safe to grant to embedded media iframes. */
const ALLOWED_EMBED_ALLOW_FEATURES: ReadonlySet<string> = new Set([
  'accelerometer',
  'autoplay',
  'clipboard-write',
  'encrypted-media',
  'fullscreen',
  'gyroscope',
  'picture-in-picture',
  'web-share',
]);

const ALLOWED_EMBED_REFERRER_POLICIES: ReadonlySet<string> = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

let cachedDocument: Document | undefined;

// Reuse one inert DOM document for serialization across calls (creating a
// JSDOM window is much slower than serializing a single element).
const getDocument = (): Document => {
  if (!cachedDocument) {
    cachedDocument = new JSDOM('').window.document;
  }
  return cachedDocument;
};

/**
 * Validates a URL for embed `parsedUrl` / iframe `src`.
 * Allows only explicit `http:` or `https:` URLs without ASCII control chars,
 * returning the trimmed string intact so `parsedUrl === url` equality holds.
 */
export const validateSafeHttpUrl = (value: unknown): string | null => {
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
    return trimmed;
  } catch {
    return null;
  }
};

const sanitizeAllow = (raw: string | null): string | undefined => {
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

const sanitizeReferrerPolicy = (raw: string | null): string | undefined => {
  if (!raw) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  return ALLOWED_EMBED_REFERRER_POLICIES.has(normalized) ? normalized : undefined;
};

const resolveNumericDimension = (
  attrValue: string | null,
  fallbackNumber: unknown,
  defaultValue: string,
): string => {
  const trimmed = attrValue?.trim();
  if (trimmed && POSITIVE_INT.test(trimmed)) {
    return trimmed;
  }
  if (typeof fallbackNumber === 'number' && Number.isFinite(fallbackNumber) && fallbackNumber > 0) {
    return String(Math.round(fallbackNumber));
  }
  return defaultValue;
};

/**
 * Parses untrusted `oembed.html` with JSDOM's inert HTML5 parser and rebuilds
 * a single clean `<iframe>` carrying only an `http(s)` `src` and allowlisted
 * attributes. Drops all other elements (`<script>`, `<img>`, `<svg>`, ...),
 * event handlers, `srcdoc`, and unsafe `allow` directives.
 *
 * Emits numeric `width` / `height` so legacy/cached SDK builds (which run
 * `.replace(/width=[0-9,"']+/, 'width="100%"')`) keep working cleanly without
 * breaking quotes, while updated SDK builds parse the iframe into React props.
 */
export const sanitizeOembedHtml = (
  html: unknown,
  fallbackSize?: { width?: unknown; height?: unknown },
): string | null => {
  if (typeof html !== 'string' || !html.trim()) {
    return null;
  }
  const fragment = JSDOM.fragment(html);
  const source = fragment.querySelector('iframe');
  if (!source) {
    return null;
  }
  const src = validateSafeHttpUrl(source.getAttribute('src'));
  if (!src) {
    return null;
  }

  const iframe = getDocument().createElement('iframe');
  iframe.setAttribute('src', src);
  iframe.setAttribute(
    'width',
    resolveNumericDimension(
      source.getAttribute('width'),
      fallbackSize?.width,
      DEFAULT_IFRAME_WIDTH,
    ),
  );
  iframe.setAttribute(
    'height',
    resolveNumericDimension(
      source.getAttribute('height'),
      fallbackSize?.height,
      DEFAULT_IFRAME_HEIGHT,
    ),
  );
  iframe.setAttribute('frameborder', '0');

  const allow = sanitizeAllow(source.getAttribute('allow'));
  if (allow) {
    iframe.setAttribute('allow', allow);
  }
  if (
    source.hasAttribute('allowfullscreen') &&
    source.getAttribute('allowfullscreen')?.trim().toLowerCase() !== 'false'
  ) {
    iframe.setAttribute('allowfullscreen', '');
  }
  const referrerPolicy = sanitizeReferrerPolicy(source.getAttribute('referrerpolicy'));
  if (referrerPolicy) {
    iframe.setAttribute('referrerpolicy', referrerPolicy);
  }
  const title = source.getAttribute('title')?.trim();
  if (title) {
    iframe.setAttribute('title', title);
  }

  return iframe.outerHTML;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const sanitizeEmbedNode = (node: Record<string, unknown>): Record<string, unknown> => {
  let changed = false;
  let nextParsedUrl = node.parsedUrl;
  let dropParsedUrl = false;

  if (node.parsedUrl !== undefined && node.parsedUrl !== null) {
    const valid = validateSafeHttpUrl(node.parsedUrl);
    if (!valid) {
      dropParsedUrl = true;
      changed = true;
    } else if (valid !== node.parsedUrl) {
      nextParsedUrl = valid;
      changed = true;
    }
  }

  let nextOembed = node.oembed;
  let dropOembed = false;
  if (isPlainObject(node.oembed) && 'html' in node.oembed) {
    const rawHtml = node.oembed.html;
    if (typeof rawHtml === 'string' && rawHtml.trim() !== '') {
      const sanitized = sanitizeOembedHtml(rawHtml, {
        width: node.oembed.width,
        height: node.oembed.height,
      });
      if (!sanitized) {
        dropOembed = true;
        changed = true;
      } else if (sanitized !== rawHtml) {
        nextOembed = { ...node.oembed, html: sanitized };
        changed = true;
      }
    } else if (rawHtml !== undefined) {
      const { html: _dropped, ...restOembed } = node.oembed;
      nextOembed = Object.keys(restOembed).length > 0 ? restOembed : undefined;
      dropOembed = nextOembed === undefined;
      changed = true;
    }
  }

  if (!changed) {
    return node;
  }

  const { parsedUrl: _prevParsedUrl, oembed: _prevOembed, ...rest } = node;
  const copy: Record<string, unknown> = { ...rest };
  if (!dropParsedUrl && nextParsedUrl !== undefined) {
    copy.parsedUrl = nextParsedUrl;
  }
  if (!dropOembed && nextOembed !== undefined) {
    copy.oembed = nextOembed;
  }
  return copy;
};

/**
 * Recursively sanitizes every `type: "embed"` node in a JSON payload
 * (`Version.data`, `Step.data`, `VersionOnLocalization.localized` / `backup`).
 * Returns the original reference unchanged when nothing needed sanitization.
 */
export const sanitizeEmbedPayload = <T>(payload: T): T => {
  if (Array.isArray(payload)) {
    let changed = false;
    const next = payload.map((item) => {
      const sanitized = sanitizeEmbedPayload(item);
      if (sanitized !== item) {
        changed = true;
      }
      return sanitized;
    });
    return (changed ? next : payload) as T;
  }
  if (!isPlainObject(payload)) {
    return payload;
  }

  const base = payload.type === 'embed' ? sanitizeEmbedNode(payload) : payload;
  let changed = base !== payload;
  let result: Record<string, unknown> = base;

  for (const [key, value] of Object.entries(base)) {
    if (key === 'oembed') {
      continue;
    }
    const sanitized = sanitizeEmbedPayload(value);
    if (sanitized !== value) {
      if (!changed) {
        result = { ...base };
        changed = true;
      }
      result[key] = sanitized;
    }
  }

  return (changed ? result : payload) as T;
};
