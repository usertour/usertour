/**
 * Server-side half of the embed html defence (GHSA-7p7x-2rqj-r7jv). Step and
 * version data are client-supplied JSON stored verbatim, and the widget
 * renders an embed's `oembed.html` and loads its `parsedUrl` in an iframe.
 * The widget no longer trusts either, but stored data should not carry a
 * payload for any renderer, so every content write and oEmbed fetch passes
 * through here.
 *
 * Per embed element:
 * - `parsedUrl` that is not an absolute http(s) url is dropped (the widget
 *   then shows its placeholder; a v2 write re-resolves it from `url`).
 * - `oembed.html` already consisting of one http(s) iframe with inert
 *   attributes and allowlisted policy values is kept byte-for-byte, so a
 *   builder save never sees its own payload rewritten. Anything else is
 *   reduced to that iframe (with numeric width/height so legacy/cached SDK
 *   builds keep working); with no usable iframe the whole `oembed` is dropped
 *   (its width/height/title describe media that will not render, and an
 *   oEmbed-provider url without a payload retries resolution on the next v2
 *   write).
 *
 * Mutates in place — the payloads are the request's own objects.
 */

import {
  EMBED_NUMERIC_DIMENSION,
  EmbedHtmlParser,
  extractSafeEmbedIframe,
  isSafeEmbedAllowValue,
  renderSafeEmbedIframe,
  sanitizeEmbedFrameBorder,
  sanitizeEmbedReferrerPolicy,
  toSafeEmbedUrl,
} from '@usertour/helpers';
import { JSDOM } from 'jsdom';

const DEFAULT_IFRAME_WIDTH = '640';
const DEFAULT_IFRAME_HEIGHT = '360';

/** Attributes an iframe may carry and still be kept verbatim: none can run script. */
const INERT_IFRAME_ATTRIBUTES = new Set([
  'src',
  'width',
  'height',
  'allow',
  'allowfullscreen',
  'frameborder',
  'referrerpolicy',
  'title',
  'loading',
  'scrolling',
  'webkitallowfullscreen',
  'mozallowfullscreen',
  'allowtransparency',
]);

let parser: EmbedHtmlParser | undefined;

// One DOM window for the whole process: creating one costs far more than a parse.
const getParser = (): EmbedHtmlParser => {
  if (!parser) {
    parser = new new JSDOM('').window.DOMParser();
  }
  return parser;
};

const fallbackNumericDimension = (value: unknown, fallback: string): string => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return String(Math.round(value));
  }
  return fallback;
};

/**
 * Is the html already exactly one http(s) iframe with only inert attributes,
 * allowlisted policy values, numeric dimensions, and no content?
 */
const isCanonicalIframeHtml = (html: string): boolean => {
  const { head, body } = getParser().parseFromString(html, 'text/html');
  // Leading <script>, <style>, <base>, <meta>, ... are hoisted into <head>.
  if (head.childNodes.length > 0) {
    return false;
  }
  const nodes = Array.from(body.childNodes).filter(
    (node) => !(node.nodeType === node.TEXT_NODE && !node.textContent?.trim()),
  );
  if (nodes.length !== 1) {
    return false;
  }
  const [node] = nodes;
  if (node.nodeType !== node.ELEMENT_NODE) {
    return false;
  }
  const iframe = node as Element;
  if (iframe.localName !== 'iframe' || iframe.childNodes.length > 0) {
    return false;
  }
  if (Array.from(iframe.attributes).some((attr) => !INERT_IFRAME_ATTRIBUTES.has(attr.name))) {
    return false;
  }
  if (toSafeEmbedUrl(iframe.getAttribute('src')) === null) {
    return false;
  }
  if (iframe.hasAttribute('allow') && !isSafeEmbedAllowValue(iframe.getAttribute('allow'))) {
    return false;
  }
  if (
    iframe.hasAttribute('referrerpolicy') &&
    sanitizeEmbedReferrerPolicy(iframe.getAttribute('referrerpolicy')) === undefined
  ) {
    return false;
  }
  if (
    iframe.hasAttribute('frameborder') &&
    sanitizeEmbedFrameBorder(iframe.getAttribute('frameborder')) === undefined
  ) {
    return false;
  }
  for (const dim of ['width', 'height'] as const) {
    if (iframe.hasAttribute(dim)) {
      const value = iframe.getAttribute(dim)?.trim() ?? '';
      if (!EMBED_NUMERIC_DIMENSION.test(value)) {
        return false;
      }
    }
  }
  return true;
};

/**
 * The html to store for an embed's oEmbed payload: the original when it is
 * already a canonical iframe, a rebuilt iframe (with numeric width/height for
 * legacy/cached SDK regex compatibility) when one can be salvaged, else null.
 */
export const sanitizeStoredEmbedHtml = (
  html: unknown,
  fallbackSize?: { width?: unknown; height?: unknown },
): string | null => {
  if (typeof html !== 'string' || !html) {
    return null;
  }
  if (isCanonicalIframeHtml(html)) {
    return html;
  }
  const iframe = extractSafeEmbedIframe(html, getParser());
  if (!iframe) {
    return null;
  }
  return renderSafeEmbedIframe({
    ...iframe,
    width: iframe.width ?? fallbackNumericDimension(fallbackSize?.width, DEFAULT_IFRAME_WIDTH),
    height: iframe.height ?? fallbackNumericDimension(fallbackSize?.height, DEFAULT_IFRAME_HEIGHT),
    frameBorder: iframe.frameBorder ?? '0',
  });
};

type EmbedNode = Record<string, unknown> & { type: 'embed' };

const sanitizeEmbedNode = (node: EmbedNode): void => {
  if (node.parsedUrl != null && toSafeEmbedUrl(node.parsedUrl) === null) {
    node.parsedUrl = undefined;
  }
  if (node.oembed == null) {
    return;
  }
  if (typeof node.oembed !== 'object' || Array.isArray(node.oembed)) {
    node.oembed = undefined;
    return;
  }
  const oembed = node.oembed as Record<string, unknown>;
  if (oembed.html == null) {
    // A provider answer without html (photo/link types) renders nothing from it.
    return;
  }
  const html = sanitizeStoredEmbedHtml(oembed.html, {
    width: oembed.width,
    height: oembed.height,
  });
  if (html === null) {
    node.oembed = undefined;
  } else {
    oembed.html = html;
  }
};

/**
 * Walk any content payload — flow step data, banner / checklist / launcher /
 * resource-center block lists, translation trees — and sanitize every embed
 * element in it. Returns the same payload for chaining.
 */
export const sanitizeEmbedsInPayload = <T>(payload: T): T => {
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!node || typeof node !== 'object') {
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.type === 'embed') {
      sanitizeEmbedNode(obj as EmbedNode);
    }
    for (const value of Object.values(obj)) visit(value);
  };
  visit(payload);
  return payload;
};
