import { JSDOM } from 'jsdom';
import { extractSafeEmbedIframe, sanitizeEmbedHtml } from '@usertour/helpers';
import { sanitizeEmbedsInPayload, sanitizeStoredEmbedHtml } from './embed-sanitize.util';

const parser = new new JSDOM('').window.DOMParser();

const YOUTUBE =
  '<iframe width="200" height="113" src="https://www.youtube.com/embed/abc?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen title="A video"></iframe>';

const LOOM =
  '<iframe src="https://www.loom.com/embed/xyz" frameborder="0" width="1280" height="720" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>';

const embed = (fields: Record<string, unknown>): Record<string, unknown> => ({
  type: 'embed',
  url: 'https://example.com/',
  children: [{ text: '' }],
  ...fields,
});

/** The step data shape the advisory's proof of concept stores. */
const stepData = (element: Record<string, unknown>) => [
  { type: 'group', children: [{ type: 'column', children: [element] }] },
];

describe('extractSafeEmbedIframe (helpers, against jsdom)', () => {
  it('keeps a provider iframe and its allowlisted attributes', () => {
    expect(extractSafeEmbedIframe(YOUTUBE, parser)).toEqual({
      src: 'https://www.youtube.com/embed/abc?feature=oembed',
      width: '200',
      height: '113',
      allow:
        'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
      allowFullScreen: true,
      frameBorder: '0',
      referrerPolicy: 'strict-origin-when-cross-origin',
      title: 'A video',
    });
  });

  it('drops event handlers, srcdoc, styles, sensitive allow directives, and non-numeric dimensions', () => {
    expect(
      extractSafeEmbedIframe(
        '<iframe src="https://example.com/e" onload="alert(1)" srcdoc="<script>alert(1)</script>" style="position:fixed" width="100%" allow="autoplay; camera *; microphone \'self\' https://evil.example; geolocation; fullscreen" referrerpolicy="bogus"></iframe>',
        parser,
      ),
    ).toEqual({
      src: 'https://example.com/e',
      allow: 'autoplay; fullscreen',
    });
  });

  it('ignores width/height that are not positive integer pixels', () => {
    expect(
      extractSafeEmbedIframe(
        '<iframe src="https://example.com/e" width="1 onload=alert(1)" height="50%"></iframe>',
        parser,
      ),
    ).toEqual({ src: 'https://example.com/e' });
  });

  it.each([
    ['img onerror (advisory PoC)', '<img src=x onerror="alert(1)">'],
    ['script', '<script>alert(1)</script>'],
    ['svg onload', '<svg onload="alert(1)"></svg>'],
    ['javascript: iframe', '<iframe src="javascript:alert(1)"></iframe>'],
    ['entity-encoded javascript: iframe', '<iframe src="&#x6a;avascript:alert(1)"></iframe>'],
    ['data: iframe', '<iframe src="data:text/html,<script>alert(1)</script>"></iframe>'],
    ['srcdoc-only iframe', '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ['commented-out iframe', '<!-- <iframe src="https://example.com/e"></iframe> -->'],
    [
      'template-wrapped iframe',
      '<template><iframe src="https://example.com/e"></iframe></template>',
    ],
    ['non-iframe provider html', '<blockquote class="twitter-tweet">hi</blockquote>'],
  ])('returns null for %s', (_, html) => {
    expect(extractSafeEmbedIframe(html, parser)).toBeNull();
    expect(sanitizeEmbedHtml(html, parser)).toBeNull();
  });

  it('salvages the iframe next to injected markup', () => {
    expect(
      sanitizeEmbedHtml(
        '<img src=x onerror="alert(1)"><iframe src="https://player.vimeo.com/video/1" allowfullscreen></iframe><script>alert(2)</script>',
        parser,
      ),
    ).toBe('<iframe src="https://player.vimeo.com/video/1" allowfullscreen></iframe>');
  });
});

describe('sanitizeStoredEmbedHtml', () => {
  it.each([
    ['YouTube', YOUTUBE],
    ['Loom', LOOM],
  ])('keeps a canonical %s iframe byte-for-byte', (_, html) => {
    expect(sanitizeStoredEmbedHtml(html)).toBe(html);
  });

  it('rebuilds an iframe with sensitive allow directives instead of keeping it verbatim', () => {
    const sanitized = sanitizeStoredEmbedHtml(
      '<iframe src="https://example.com/e" width="640" height="360" allow="autoplay; camera *; microphone \'self\'; fullscreen"></iframe>',
    );
    expect(sanitized).toBe(
      '<iframe src="https://example.com/e" width="640" height="360" allow="autoplay; fullscreen" frameborder="0"></iframe>',
    );
  });

  it('preserves explicit allow denials both canonically and when rebuilding', () => {
    const canonical =
      '<iframe src="https://example.com/e" width="640" height="360" allow="autoplay \'none\'; fullscreen \'none\'" frameborder="0"></iframe>';
    expect(sanitizeStoredEmbedHtml(canonical)).toBe(canonical);

    expect(
      sanitizeStoredEmbedHtml(
        '<iframe src="https://example.com/e" width="640" height="360" allow="autoplay \'none\'; camera *; fullscreen \'none\'" onload="alert(1)"></iframe>',
      ),
    ).toBe(
      '<iframe src="https://example.com/e" width="640" height="360" allow="autoplay \'none\'; fullscreen \'none\'" frameborder="0"></iframe>',
    );
  });

  it('rebuilds percentage width/height into numeric dimensions compatible with legacy SDK regex', () => {
    const sanitized = sanitizeStoredEmbedHtml(
      '<iframe src="https://example.com/e" width="100%" height="100%"></iframe>',
      { width: 800, height: 450 },
    );
    expect(sanitized).toBe(
      '<iframe src="https://example.com/e" width="800" height="450" frameborder="0"></iframe>',
    );
    expect(
      sanitized
        ?.replace(/width=[0-9,"']+/, 'width="100%"')
        .replace(/height=[0-9,"']+/, 'height="100%"'),
    ).toContain('width="100%" height="100%"');
  });

  it('rebuilds an iframe that carries an event handler', () => {
    expect(
      sanitizeStoredEmbedHtml('<iframe src="https://example.com/e" onload="alert(1)"></iframe>'),
    ).toBe(
      '<iframe src="https://example.com/e" width="640" height="360" frameborder="0"></iframe>',
    );
  });

  it('rebuilds when markup is hoisted into <head>', () => {
    expect(
      sanitizeStoredEmbedHtml(
        '<style>body{display:none}</style><iframe src="https://example.com/e"></iframe>',
      ),
    ).toBe(
      '<iframe src="https://example.com/e" width="640" height="360" frameborder="0"></iframe>',
    );
  });

  it('rebuilds when the iframe has siblings', () => {
    expect(
      sanitizeStoredEmbedHtml('<iframe src="https://example.com/e"></iframe><img src=x onerror=1>'),
    ).toBe(
      '<iframe src="https://example.com/e" width="640" height="360" frameborder="0"></iframe>',
    );
  });

  it('returns null when no safe iframe exists', () => {
    expect(sanitizeStoredEmbedHtml('<img src=x onerror="alert(1)">')).toBeNull();
    expect(sanitizeStoredEmbedHtml('<iframe src="javascript:alert(1)"></iframe>')).toBeNull();
    expect(sanitizeStoredEmbedHtml('')).toBeNull();
    expect(sanitizeStoredEmbedHtml(42)).toBeNull();
  });
});

describe('sanitizeEmbedsInPayload', () => {
  it('neutralizes the advisory proof of concept', () => {
    const element = embed({
      parsedUrl: 'https://example.com/',
      oembed: {
        html: `<img src=x onerror="fetch('/graphql',{method:'POST',credentials:'include'})">`,
        width: 640,
        height: 360,
      },
    });
    const steps = [{ cvid: 's1', data: stepData(element) }];

    sanitizeEmbedsInPayload(steps);

    expect(element.oembed).toBeUndefined();
    expect(element.parsedUrl).toBe('https://example.com/');
    expect(JSON.stringify(steps)).not.toContain('onerror');
  });

  it('drops a javascript: parsedUrl (iframe fallback vector)', () => {
    const element = embed({ parsedUrl: 'javascript:alert(document.domain)' });
    sanitizeEmbedsInPayload(stepData(element));
    expect(element.parsedUrl).toBeUndefined();
  });

  it('leaves a legitimate provider embed untouched', () => {
    const element = embed({
      url: 'https://www.youtube.com/watch?v=abc',
      parsedUrl: 'https://www.youtube.com/watch?v=abc',
      oembed: { html: YOUTUBE, width: 200, height: 113, title: 'A video' },
    });
    const before = structuredClone(element);
    sanitizeEmbedsInPayload(stepData(element));
    expect(element).toEqual(before);
  });

  it('reduces html with a usable iframe and keeps the payload metadata', () => {
    const element = embed({
      parsedUrl: 'https://example.com/',
      oembed: {
        html: '<iframe src="https://example.com/e" onload="alert(1)"></iframe>',
        width: 640,
        height: 360,
      },
    });
    sanitizeEmbedsInPayload([element]);
    expect(element.oembed).toEqual({
      html: '<iframe src="https://example.com/e" width="640" height="360" frameborder="0"></iframe>',
      width: 640,
      height: 360,
    });
  });

  it('keeps an oembed without html and drops a malformed one', () => {
    const photo = embed({ oembed: { width: 10, height: 10, thumbnail_url: 'https://x/y.png' } });
    const malformed = embed({ oembed: '<img src=x onerror=alert(1)>' });
    sanitizeEmbedsInPayload([photo, malformed]);
    expect(photo.oembed).toEqual({ width: 10, height: 10, thumbnail_url: 'https://x/y.png' });
    expect(malformed.oembed).toBeUndefined();
  });

  it('walks non-flow block lists and ignores non-embed nodes', () => {
    const element = embed({ parsedUrl: 'javascript:alert(1)' });
    const image = { type: 'image', url: 'javascript:not-an-embed' };
    const data = { items: [{ blocks: [element, image] }] };
    sanitizeEmbedsInPayload(data);
    expect(element.parsedUrl).toBeUndefined();
    expect(image.url).toBe('javascript:not-an-embed');
  });

  it('tolerates empty payloads', () => {
    expect(sanitizeEmbedsInPayload(undefined)).toBeUndefined();
    expect(sanitizeEmbedsInPayload(null)).toBeNull();
    expect(sanitizeEmbedsInPayload([])).toEqual([]);
  });
});
