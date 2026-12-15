import { TEMPLATE_IMAGE_URLS } from '@usertour/constants';

import { collectLegacyFileKeys } from './legacy-file-key.util';

const BASE = 'https://assets.example.com';
const ID = '5d9975de-f095-40ee-a6f9-8da3c3c38515';

const keysIn = (value: unknown, baseUrls = [BASE]) => {
  const keys = new Set<string>();
  collectLegacyFileKeys(value, baseUrls, keys);
  return [...keys].sort();
};

describe('collectLegacyFileKeys', () => {
  it('finds URLs at any depth of a JSON value', () => {
    expect(
      keysIn({
        logo: `${BASE}/${ID}/logo.png`,
        children: [{ element: { type: 'image', url: `${BASE}/${ID}/a.webp` } }],
      }),
    ).toEqual([`${ID}/a.webp`, `${ID}/logo.png`]);
  });

  it('keeps spaces in a URL that is the whole string, and also tries it decoded', () => {
    expect(keysIn(`${BASE}/${ID}/my photo.png`)).toContain(`${ID}/my photo.png`);
    expect(keysIn(`${BASE}/${ID}/my%20photo.png`)).toContain(`${ID}/my photo.png`);
  });

  it('finds URLs inside longer text', () => {
    expect(keysIn(`background: url("${BASE}/${ID}/bg.png") no-repeat`)).toEqual([`${ID}/bg.png`]);
    expect(keysIn(`<img src='${BASE}/${ID}/a.png'> and ${BASE}/${ID}/b.png`)).toEqual([
      `${ID}/a.png`,
      `${ID}/b.png`,
    ]);
  });

  it('preserves spaces and parentheses in quoted CSS and HTML URLs', () => {
    expect(keysIn(`background: url("${BASE}/${ID}/team photo (1).png");`)).toContain(
      `${ID}/team photo (1).png`,
    );
    expect(keysIn(`background: url('${BASE}/${ID}/team(1).png?v=2');`)).toContain(
      `${ID}/team(1).png`,
    );
    expect(keysIn(`<img src="${BASE}/${ID}/team photo.png" alt="team">`)).toContain(
      `${ID}/team photo.png`,
    );
    expect(
      keysIn(`<div style="background: url(&quot;${BASE}/${ID}/team photo (1).png&quot;)">`),
    ).toContain(`${ID}/team photo (1).png`);
    expect(keysIn(`url(\\"${BASE}/${ID}/team photo (1).png\\")`)).toContain(
      `${ID}/team photo (1).png`,
    );
  });

  it('also tries the URL without a query or fragment', () => {
    expect(keysIn(`${BASE}/${ID}/a.png?v=2`)).toContain(`${ID}/a.png`);
  });

  it('matches legacy URLs that had double slashes from a trailing slash on AWS_S3_DOMAIN', () => {
    expect(keysIn(`${BASE}//${ID}/logo.png`)).toEqual([`${ID}/logo.png`]);
    expect(keysIn(`url("${BASE}///${ID}/bg.png")`)).toEqual([`${ID}/bg.png`]);
    expect(keysIn(`${BASE}//projects/p1/${ID}.png`)).toEqual([]);
  });

  it('only takes {uuid}/{file name} keys under a known base URL', () => {
    expect(
      keysIn([
        `${BASE}/projects/p1/${ID}.png`,
        `${BASE}/pending/${ID}`,
        `${BASE}/images/logo.png`,
        `${BASE}/${ID}/nested/a.png`,
        `${BASE}/${ID}/..`,
        `https://other.example.com/${ID}/a.png`,
        `${BASE}.evil.com/${ID}/a.png`,
        'data:image/png;base64,AAAA',
      ]),
    ).toEqual([]);
  });

  it('checks every base URL', () => {
    expect(
      keysIn(
        [`${BASE}/${ID}/a.png`, `https://cdn.example.com/${ID}/b.png`],
        [BASE, 'https://cdn.example.com'],
      ),
    ).toEqual([`${ID}/a.png`, `${ID}/b.png`]);
  });

  it('never takes a template image, whatever base URL it is under', () => {
    const templateKey = new URL(TEMPLATE_IMAGE_URLS.modalWelcome).pathname.slice(1);
    expect(keysIn(TEMPLATE_IMAGE_URLS.modalWelcome, ['https://assets.usertour.io'])).toEqual([]);
    expect(keysIn(`${BASE}/${templateKey}`)).toEqual([]);
  });
});
