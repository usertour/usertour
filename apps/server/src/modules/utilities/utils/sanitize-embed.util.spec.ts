import {
  sanitizeEmbedPayload,
  sanitizeOembedHtml,
  validateSafeHttpUrl,
} from './sanitize-embed.util';

describe('sanitize-embed.util', () => {
  describe('validateSafeHttpUrl', () => {
    it('accepts http(s) URLs without altering trailing slashes', () => {
      expect(validateSafeHttpUrl('https://example.com')).toBe('https://example.com');
      expect(validateSafeHttpUrl('  https://www.youtube.com/watch?v=abc  ')).toBe(
        'https://www.youtube.com/watch?v=abc',
      );
      expect(validateSafeHttpUrl('http://localhost:3000/embed')).toBe(
        'http://localhost:3000/embed',
      );
    });

    it.each([
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.example/embed',
      '/relative/path',
      'ok',
      '',
      null,
      undefined,
    ])('rejects unsafe URL %p', (input) => {
      expect(validateSafeHttpUrl(input)).toBeNull();
    });
  });

  describe('sanitizeOembedHtml', () => {
    it('rebuilds a valid provider iframe with numeric dimensions and allowlisted attributes', () => {
      const html =
        '<iframe width="560" height="315" src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="YouTube video" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>';

      const sanitized = sanitizeOembedHtml(html);
      expect(sanitized).toBe(
        '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" width="560" height="315" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen="" referrerpolicy="strict-origin-when-cross-origin" title="YouTube video"></iframe>',
      );
      // Verify legacy SDK regex still rewrites width/height cleanly without malformed quotes.
      expect(
        sanitized
          ?.replace(/width=[0-9,"']+/, 'width="100%"')
          .replace(/height=[0-9,"']+/, 'height="100%"'),
      ).toContain('width="100%" height="100%"');
    });

    it('strips scripts, sibling markup, event handlers, srcdoc, and unsafe allow features', () => {
      const poisoned =
        '<img src=x onerror="alert(1)"><script>alert(2)</script>' +
        '<iframe src="https://player.vimeo.com/video/123" onload="alert(3)" srcdoc="<script>alert(4)</script>" allow="autoplay; camera *; microphone \'self\' https://evil.example; geolocation; fullscreen" style="position:fixed"></iframe>' +
        '<svg onload="alert(5)"></svg>';

      const sanitized = sanitizeOembedHtml(poisoned, { width: 800, height: 450 });
      expect(sanitized).toBe(
        '<iframe src="https://player.vimeo.com/video/123" width="800" height="450" frameborder="0" allow="autoplay; fullscreen"></iframe>',
      );
      expect(sanitized).not.toContain('onerror');
      expect(sanitized).not.toContain('onload');
      expect(sanitized).not.toContain('srcdoc');
      expect(sanitized).not.toContain('script');
      expect(sanitized).not.toContain('camera');
      expect(sanitized).not.toContain('microphone');
      expect(sanitized).not.toContain('geolocation');
    });

    it.each([
      '<img src=x onerror="fetch(\'/graphql\')">',
      '<script>alert(1)</script>',
      '<iframe></iframe>',
      '<iframe src="javascript:alert(1)"></iframe>',
      '<iframe src="&#x6a;avascript:alert(1)"></iframe>',
      '<iframe src="data:text/html,<script>alert(1)</script>"></iframe>',
      '<iframe src="//evil.example/embed"></iframe>',
      '<!-- <iframe src="https://evil.example/embed"></iframe> --><script>alert(1)</script>',
      '<template><iframe src="https://evil.example/embed"></iframe></template>',
      'plain text only',
      '',
    ])('rejects non-iframe or unsafe oEmbed payload: %p', (payload) => {
      expect(sanitizeOembedHtml(payload)).toBeNull();
    });
  });

  describe('sanitizeEmbedPayload', () => {
    it('strips poisoned oembed.html and javascript: parsedUrl anywhere in nested content JSON', () => {
      const input = [
        {
          type: 'group',
          children: [
            {
              type: 'column',
              children: [
                {
                  type: 'embed',
                  url: 'https://example.com/',
                  parsedUrl: 'https://example.com/',
                  oembed: {
                    html: '<img src=x onerror="alert(1)">',
                    width: 640,
                    height: 360,
                  },
                  children: [{ text: '' }],
                },
                {
                  type: 'embed',
                  url: 'javascript:alert(1)',
                  parsedUrl: 'javascript:alert(1)',
                  children: [{ text: '' }],
                },
                {
                  type: 'embed',
                  url: 'https://www.youtube.com/watch?v=abc',
                  parsedUrl: 'https://www.youtube.com/watch?v=abc',
                  oembed: {
                    html: '<iframe src="https://www.youtube.com/embed/abc" onload="alert(1)"></iframe><script>evil()</script>',
                    width: 640,
                    height: 360,
                  },
                  children: [{ text: '' }],
                },
              ],
            },
          ],
        },
      ];

      const output = sanitizeEmbedPayload(input);
      const embeds = output[0].children[0].children;

      expect(embeds[0]).toEqual({
        type: 'embed',
        url: 'https://example.com/',
        parsedUrl: 'https://example.com/',
        children: [{ text: '' }],
      });
      expect(embeds[1]).toEqual({
        type: 'embed',
        url: 'javascript:alert(1)',
        children: [{ text: '' }],
      });
      expect(embeds[2]).toEqual({
        type: 'embed',
        url: 'https://www.youtube.com/watch?v=abc',
        parsedUrl: 'https://www.youtube.com/watch?v=abc',
        oembed: {
          html: '<iframe src="https://www.youtube.com/embed/abc" width="640" height="360" frameborder="0"></iframe>',
          width: 640,
          height: 360,
        },
        children: [{ text: '' }],
      });
    });

    it('returns the exact same reference when payload contains no unsafe embed nodes', () => {
      const clean = [
        {
          type: 'paragraph',
          children: [{ text: 'Hello world' }],
        },
        {
          type: 'embed',
          url: 'https://example.com',
          parsedUrl: 'https://example.com',
          oembed: {
            html: '<iframe src="https://www.youtube.com/embed/abc" width="640" height="360" frameborder="0"></iframe>',
            width: 640,
            height: 360,
          },
        },
      ];

      expect(sanitizeEmbedPayload(clean)).toBe(clean);
    });
  });
});
