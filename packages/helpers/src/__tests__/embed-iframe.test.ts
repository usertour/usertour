import { renderSafeEmbedIframe, toSafeEmbedUrl } from '../embed-iframe';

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
