import {
  type EmbedDomParserConstructor,
  type EmbedIframeElementLike,
  extractSafeEmbedIframe,
  normalizeSafeEmbedUrl,
  parseSafeEmbedIframe,
  sanitizeEmbedAllow,
  sanitizeEmbedReferrerPolicy,
} from '../embed-iframe';

const makeIframeElement = (attrs: Record<string, string>): EmbedIframeElementLike => {
  const lowered = new Map(Object.entries(attrs).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    getAttribute: (name: string) => lowered.get(name.toLowerCase()) ?? null,
    hasAttribute: (name: string) => lowered.has(name.toLowerCase()),
  };
};

describe('embed-iframe sanitizer', () => {
  describe('normalizeSafeEmbedUrl', () => {
    it('accepts explicit http(s) URLs and trims surrounding whitespace', () => {
      expect(normalizeSafeEmbedUrl('https://www.youtube.com/embed/abc?rel=0')).toBe(
        'https://www.youtube.com/embed/abc?rel=0',
      );
      expect(normalizeSafeEmbedUrl('  http://example.com/embed/1  ')).toBe(
        'http://example.com/embed/1',
      );
    });

    it.each([
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      '  javascript:alert(document.domain)',
      'java\tscript:alert(1)',
      'https://example.com/a\nb',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'blob:https://example.com/123',
      '//evil.example.com/embed',
      '/internal/admin',
      '',
      '   ',
      null,
      undefined,
      123,
    ])('rejects unsafe or non-http(s) URL %p', (input) => {
      expect(normalizeSafeEmbedUrl(input)).toBeNull();
    });
  });

  describe('sanitizeEmbedAllow', () => {
    it('keeps allowlisted media features and strips sensitive directives and origins', () => {
      expect(
        sanitizeEmbedAllow(
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
        ),
      ).toBe(
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
      );
      expect(
        sanitizeEmbedAllow(
          "autoplay *; camera *; microphone 'self' https://evil.example; geolocation; fullscreen; payment; autoplay",
        ),
      ).toBe('autoplay; fullscreen');
      expect(sanitizeEmbedAllow('camera *; microphone *')).toBeUndefined();
      expect(sanitizeEmbedAllow('')).toBeUndefined();
      expect(sanitizeEmbedAllow(null)).toBeUndefined();
    });
  });

  describe('sanitizeEmbedReferrerPolicy', () => {
    it('keeps valid referrer policy values and drops invalid ones', () => {
      expect(sanitizeEmbedReferrerPolicy('strict-origin-when-cross-origin')).toBe(
        'strict-origin-when-cross-origin',
      );
      expect(sanitizeEmbedReferrerPolicy('  NO-REFERRER ')).toBe('no-referrer');
      expect(sanitizeEmbedReferrerPolicy('bogus-policy')).toBeUndefined();
      expect(sanitizeEmbedReferrerPolicy(null)).toBeUndefined();
    });
  });

  describe('extractSafeEmbedIframe', () => {
    it('extracts only safe iframe properties and ignores event handlers and srcdoc', () => {
      const iframe = makeIframeElement({
        src: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
        title: 'Demo video',
        allow: 'autoplay; camera *; fullscreen',
        allowfullscreen: '',
        referrerpolicy: 'strict-origin-when-cross-origin',
        srcdoc: '<script>alert(1)</script>',
        onload: 'alert(1)',
        onerror: 'alert(1)',
        style: 'position:fixed',
      });

      expect(extractSafeEmbedIframe(iframe)).toEqual({
        src: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
        title: 'Demo video',
        allow: 'autoplay; fullscreen',
        allowFullScreen: true,
        referrerPolicy: 'strict-origin-when-cross-origin',
      });
    });

    it('drops allowfullscreen when explicitly set to false', () => {
      const iframe = makeIframeElement({
        src: 'https://player.vimeo.com/video/123',
        allowfullscreen: 'false',
      });
      expect(extractSafeEmbedIframe(iframe)).toEqual({
        src: 'https://player.vimeo.com/video/123',
      });
    });

    it('returns null when src is missing or non-http(s)', () => {
      expect(extractSafeEmbedIframe(null)).toBeNull();
      expect(extractSafeEmbedIframe(makeIframeElement({}))).toBeNull();
      expect(extractSafeEmbedIframe(makeIframeElement({ src: 'javascript:alert(1)' }))).toBeNull();
      expect(
        extractSafeEmbedIframe(makeIframeElement({ src: 'data:text/html,<script>1</script>' })),
      ).toBeNull();
    });
  });

  describe('parseSafeEmbedIframe', () => {
    it('parses using the supplied DOMParser and returns safe iframe props', () => {
      const fakeIframe = makeIframeElement({
        src: 'https://www.loom.com/embed/abc',
        title: 'Loom walkthrough',
        allowfullscreen: '',
      });
      const FakeParser: EmbedDomParserConstructor = class {
        parseFromString() {
          return { querySelector: () => fakeIframe };
        }
      };

      expect(parseSafeEmbedIframe('<iframe></iframe>', FakeParser)).toEqual({
        src: 'https://www.loom.com/embed/abc',
        title: 'Loom walkthrough',
        allowFullScreen: true,
      });
    });

    it('fails closed when DOMParser is unavailable or input is empty', () => {
      expect(parseSafeEmbedIframe('<iframe src="https://example.com"></iframe>', undefined)).toBe(
        null,
      );
      expect(parseSafeEmbedIframe('', undefined)).toBeNull();
      expect(parseSafeEmbedIframe(null, undefined)).toBeNull();
    });
  });
});
