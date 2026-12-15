import { sniffImageType } from './sniff-image-type.util';

const text = (value: string) => Buffer.from(value, 'utf8');

describe('sniffImageType', () => {
  it.each([
    ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])],
    ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])],
    ['image/gif', text('GIF89a....')],
    ['image/webp', Buffer.concat([text('RIFF'), Buffer.alloc(4), text('WEBPVP8 ')])],
  ])('recognizes %s by its signature', (mimeType, head) => {
    expect(sniffImageType(head)).toBe(mimeType);
  });

  it.each([
    ['a bare root', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'],
    [
      'an XML declaration, comment and DOCTYPE',
      '<?xml version="1.0"?>\n<!-- Generator: x -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg>',
    ],
    ['a byte order mark', '\uFEFF<svg/>'],
  ])('recognizes an SVG with %s', (_, value) => {
    expect(sniffImageType(text(value))).toBe('image/svg+xml');
  });

  it.each([
    ['HTML', '<!doctype html><svg></svg>'],
    ['a DOCTYPE with an internal subset', '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>'],
    ['a DOCTYPE for another element', '<!DOCTYPE svgx><svg/>'],
    ['an unclosed comment', '<!-- <svg/>'],
    ['an unclosed XML declaration', '<?xml version="1.0" <svg/>'],
    ['a stylesheet processing instruction', '<?xml-stylesheet href="x.css"?><svg/>'],
    ['text before the root', 'hello <svg/>'],
    ['an element named like svg', '<svgx/>'],
  ])('rejects %s', (_, value) => {
    expect(sniffImageType(text(value))).toBeNull();
  });

  it('handles long whitespace and comments without catastrophic backtracking', () => {
    const start = performance.now();
    expect(sniffImageType(text(`${' '.repeat(4096)}x`))).toBeNull();
    expect(sniffImageType(text(`${'<!-- --> '.repeat(400)}x`))).toBeNull();
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('rejects anything else, whatever it is called', () => {
    expect(sniffImageType(text('%PDF-1.7'))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});
