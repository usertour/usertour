import {
  isSafeEmbedAllowValue,
  renderSafeEmbedIframe,
  sanitizeEmbedAllow,
  sanitizeEmbedFrameBorder,
  sanitizeEmbedReferrerPolicy,
  toSafeEmbedUrl,
} from '../embed-iframe';

// extractSafeEmbedIframe / sanitizeEmbedHtml need a DOM parser; they are
// covered against jsdom in apps/server (embed-sanitize.util.spec.ts).

describe('toSafeEmbedUrl', () => {
  it('accepts absolute http(s) urls', () => {
    expect(toSafeEmbedUrl('https://www.youtube.com/embed/abc')).toBe(
      'https://www.youtube.com/embed/abc',
    );
    expect(toSafeEmbedUrl('http://example.com/x?y=1')).toBe('http://example.com/x?y=1');
  });

  it('reads protocol-relative urls as https', () => {
    expect(toSafeEmbedUrl('//player.vimeo.com/video/1')).toBe('https://player.vimeo.com/video/1');
  });

  it.each([
    'javascript:alert(document.domain)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'https://example.com/a\nb',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://example.com/uuid',
    '/relative/path',
    'example.com',
    '',
    '   ',
  ])('refuses %p', (value) => {
    expect(toSafeEmbedUrl(value)).toBeNull();
  });

  it('refuses non-strings', () => {
    expect(toSafeEmbedUrl(undefined)).toBeNull();
    expect(toSafeEmbedUrl(null)).toBeNull();
    expect(toSafeEmbedUrl(42)).toBeNull();
    expect(toSafeEmbedUrl({ href: 'https://example.com' })).toBeNull();
  });
});

describe('embed attribute sanitizers', () => {
  it('restricts allow directives to safe media features and strips wildcards/origins', () => {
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
  });

  it('preserves explicit denials and never broadens restricted allow directives', () => {
    expect(sanitizeEmbedAllow("autoplay 'none'; fullscreen 'none'")).toBe(
      "autoplay 'none'; fullscreen 'none'",
    );
    expect(sanitizeEmbedAllow("autoplay 'NONE'; picture-in-picture 'self'")).toBe(
      "autoplay 'none'; picture-in-picture 'none'",
    );
    expect(sanitizeEmbedAllow("autoplay https://other.example; fullscreen 'src'")).toBe(
      "autoplay 'none'; fullscreen",
    );
    expect(sanitizeEmbedAllow("autoplay 'none'; autoplay")).toBe("autoplay 'none'");
    expect(sanitizeEmbedAllow("autoplay 'src' https://other.example")).toBe('autoplay');
  });

  it('recognizes canonical safe allow values vs unsafe ones', () => {
    expect(isSafeEmbedAllowValue('autoplay; fullscreen; picture-in-picture')).toBe(true);
    expect(isSafeEmbedAllowValue("autoplay 'none'; fullscreen 'none'")).toBe(true);
    expect(isSafeEmbedAllowValue('autoplay; camera *')).toBe(false);
    expect(isSafeEmbedAllowValue("autoplay 'self' https://evil.example")).toBe(false);
    expect(isSafeEmbedAllowValue('autoplay *')).toBe(false);
  });

  it('whitelists referrerPolicy and frameBorder values', () => {
    expect(sanitizeEmbedReferrerPolicy('strict-origin-when-cross-origin')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(sanitizeEmbedReferrerPolicy('  NO-REFERRER ')).toBe('no-referrer');
    expect(sanitizeEmbedReferrerPolicy('bogus')).toBeUndefined();

    expect(sanitizeEmbedFrameBorder('0')).toBe('0');
    expect(sanitizeEmbedFrameBorder('1')).toBe('1');
    expect(sanitizeEmbedFrameBorder('0" onload="alert(1)')).toBeUndefined();
  });
});

describe('renderSafeEmbedIframe', () => {
  it('serializes only the given attributes', () => {
    expect(
      renderSafeEmbedIframe({
        src: 'https://www.youtube.com/embed/abc',
        width: '200',
        height: '113',
        allow: 'autoplay; fullscreen',
        allowFullScreen: true,
        frameBorder: '0',
        title: 'Video',
      }),
    ).toBe(
      '<iframe src="https://www.youtube.com/embed/abc" width="200" height="113" allow="autoplay; fullscreen" frameborder="0" title="Video" allowfullscreen></iframe>',
    );
  });

  it('escapes attribute values so they cannot break out', () => {
    const html = renderSafeEmbedIframe({
      src: 'https://example.com/?a=1&b=2',
      title: '"><img src=x onerror=alert(1)>',
    });
    expect(html).toBe(
      '<iframe src="https://example.com/?a=1&amp;b=2" title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"></iframe>',
    );
  });
});
