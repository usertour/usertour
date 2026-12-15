/**
 * Embed blocks store an oEmbed payload whose `html` is rendered by the widget,
 * both in the builder (dashboard origin) and by the SDK (customer origin).
 * Step data is client-supplied JSON, so that html is untrusted: anyone who can
 * edit content could otherwise store `<img onerror=...>` and run script in an
 * admin's dashboard session (GHSA-7p7x-2rqj-r7jv).
 *
 * The providers in the registry (YouTube, Vimeo, Loom, ...) answer with one
 * `<iframe>`, so the payload is reduced to exactly that: the first iframe
 * whose src is http(s), carrying only an allowlist of inert attributes. The
 * widget renders the result as a React element (no innerHTML); the server
 * stores the same reduction re-serialized, so both read the same rules.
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
const DIMENSION = /^\d+(?:\.\d+)?%?$/;

/**
 * The url as an absolute http(s) url, or null. Protocol-relative urls
 * (`//player.example.com/...`, still answered by some providers) are read as
 * https. Anything else — `javascript:`, `data:`, relative paths — is refused.
 */
export const toSafeEmbedUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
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

const textAttribute = (element: Element, name: string): string | undefined => {
  const value = element.getAttribute(name);
  return value ? value : undefined;
};

const dimensionAttribute = (element: Element, name: string): string | undefined => {
  const value = element.getAttribute(name)?.trim();
  return value && DIMENSION.test(value) ? value : undefined;
};

/**
 * Reduce oEmbed html to its first http(s) iframe, or null when it has none.
 * Scripts, event handlers, `srcdoc`, styles and every other element are gone:
 * the result is rebuilt from the allowlisted attributes, never passed through.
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
    width: dimensionAttribute(iframe, 'width'),
    height: dimensionAttribute(iframe, 'height'),
    allow: textAttribute(iframe, 'allow'),
    frameBorder: textAttribute(iframe, 'frameborder'),
    referrerPolicy: textAttribute(iframe, 'referrerpolicy'),
    title: textAttribute(iframe, 'title'),
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      result[key as keyof typeof optional] = value;
    }
  }
  if (iframe.hasAttribute('allowfullscreen')) {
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
