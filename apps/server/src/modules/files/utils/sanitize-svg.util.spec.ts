import { JSDOM } from 'jsdom';

import { sanitizeSvg } from './sanitize-svg.util';

const sanitize = (svg: string) => sanitizeSvg(Buffer.from(svg, 'utf8'))?.toString('utf8') ?? null;

/** Parses as a standalone SVG file would be: strict XML, no HTML recovery. */
const parseAsSvgFile = (xml: string) =>
  new JSDOM(xml, { contentType: 'image/svg+xml' }).window.document.documentElement;

describe('sanitizeSvg', () => {
  it('keeps a design-tool export intact as a standalone SVG file', () => {
    const output = sanitize(
      `<?xml version="1.0" encoding="UTF-8"?>
<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
      <stop stop-color="#5B6CFF"/><stop offset="1" stop-color="#9B5BFF"/>
    </linearGradient>
    <clipPath id="c"><rect width="24" height="24"/></clipPath>
    <filter id="f"><feGaussianBlur stdDeviation="1"/></filter>
  </defs>
  <g clip-path="url(#c)" filter="url(#f)"><path d="M0 0h24v24H0z" fill="url(#g)"/></g>
  <text x="2" y="20">A&nbsp;B</text>
</svg>`,
    );

    const root = parseAsSvgFile(output as string);
    expect(root.localName).toBe('svg');
    expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(root.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(root.getElementsByTagName('linearGradient')).toHaveLength(1);
    expect(root.getElementsByTagName('clipPath')).toHaveLength(1);
    expect(root.getElementsByTagName('feGaussianBlur')[0].getAttribute('stdDeviation')).toBe('1');
    expect(root.getElementsByTagName('stop')[0].getAttribute('stop-color')).toBe('#5B6CFF');
    // An HTML entity would make the file unparseable as XML.
    expect(output).not.toContain('&nbsp;');
    expect(root.getElementsByTagName('text')[0].textContent).toBe('A\u00a0B');
  });

  it('removes everything that can run script or act as a page', () => {
    const output =
      sanitize(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">
  <script>alert(2)</script>
  <a href="javascript:alert(3)"><rect width="1" height="1" onclick="alert(4)"/></a>
  <foreignObject><iframe src="https://example.com"></iframe></foreignObject>
  <use xlink:href="https://example.com/sprite.svg#icon"/>
  <animate attributeName="href" to="javascript:alert(5)"/>
  <set attributeName="onmouseover" to="alert(6)"/>
  <circle r="1"/>
</svg>`) as string;

    parseAsSvgFile(output);
    expect(output).not.toMatch(/alert|javascript:|<script|onload|onclick|foreignObject|iframe/i);
    expect(output).not.toMatch(/<use|<animate|<set/);
    expect(output).toContain('<circle');
    expect(output).toContain('<rect');
  });

  it('returns null when there is no SVG root', () => {
    expect(sanitize('<p>hello</p>')).toBeNull();
    expect(sanitize('<script>alert(1)</script>')).toBeNull();
    expect(sanitize('')).toBeNull();
  });
});
