import type { CaptureResult } from 'posthog-js';

// Map the ESM dist entrypoint to posthog-js's identical CJS build so Jest (node)
// executes the real SDK — persistence, event enrichment, exception coercers,
// stack parser, and before_send pipeline — without mocking posthog behavior.
jest.mock('posthog-js/dist/module.no-external', () =>
  jest.requireActual('posthog-js/lib/src/entrypoints/module.no-external.es'),
);

const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const SECRET = 'secret-customer-token@example.test';

const originalDescriptors = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  self: Object.getOwnPropertyDescriptor(globalThis, 'self'),
  location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
  localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  screen: Object.getOwnPropertyDescriptor(globalThis, 'screen'),
  innerWidth: Object.getOwnPropertyDescriptor(globalThis, 'innerWidth'),
  innerHeight: Object.getOwnPropertyDescriptor(globalThis, 'innerHeight'),
  addEventListener: Object.getOwnPropertyDescriptor(globalThis, 'addEventListener'),
  removeEventListener: Object.getOwnPropertyDescriptor(globalThis, 'removeEventListener'),
  fetch: Object.getOwnPropertyDescriptor(globalThis, 'fetch'),
  onerror: Object.getOwnPropertyDescriptor(globalThis, 'onerror'),
  onunhandledrejection: Object.getOwnPropertyDescriptor(globalThis, 'onunhandledrejection'),
};

function installBrowserShims() {
  const loc = {
    origin: ORIGIN,
    href: `${ORIGIN}/auth/invite/${SECRET}?email=${SECRET}#frag=${SECRET}`,
    pathname: `/auth/invite/${SECRET}`,
    host: HOST,
    hostname: HOST,
    protocol: 'https:',
    search: `?email=${SECRET}`,
    hash: `#frag=${SECRET}`,
  };
  Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
  Object.defineProperty(globalThis, 'self', { value: globalThis, configurable: true });
  Object.defineProperty(globalThis, 'location', { value: loc, configurable: true });
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: {
      location: loc,
      readyState: 'complete',
      visibilityState: 'visible',
      title: `Private Workspace ${SECRET}`,
      referrer: `https://referrer.example/${SECRET}?q=${SECRET}`,
      URL: loc.href,
      cookie: '',
      body: {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      createElement: () => {
        let href = '';
        return {
          set href(value: string) {
            href = value;
            try {
              const parsed = new URL(value);
              this.host = parsed.host;
              this.hostname = parsed.hostname;
              this.pathname = parsed.pathname;
              this.protocol = parsed.protocol;
              this.search = parsed.search;
              this.hash = parsed.hash;
            } catch {
              // ignore invalid URLs
            }
          },
          get href() {
            return href;
          },
          host: '',
          hostname: '',
          pathname: '',
          protocol: '',
          search: '',
          hash: '',
        };
      },
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      vendor: 'Google Inc.',
      language: 'en-US',
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'screen', {
    value: { width: 1440, height: 900 },
    configurable: true,
  });
  Object.defineProperty(globalThis, 'innerWidth', { value: 1440, configurable: true });
  Object.defineProperty(globalThis, 'innerHeight', { value: 900, configurable: true });
  Object.defineProperty(globalThis, 'addEventListener', { value: jest.fn(), configurable: true });
  Object.defineProperty(globalThis, 'removeEventListener', {
    value: jest.fn(),
    configurable: true,
  });
  Object.defineProperty(globalThis, 'fetch', {
    value: jest.fn(async () => ({
      status: 200,
      ok: true,
      text: async () => '1',
      json: async () => ({}),
    })),
    configurable: true,
  });
  Object.defineProperty(globalThis, 'onerror', {
    value: undefined,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'onunhandledrejection', {
    value: undefined,
    writable: true,
    configurable: true,
  });
}

function restoreBrowserShims() {
  for (const [key, desc] of Object.entries(originalDescriptors)) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
  }
  Reflect.deleteProperty(globalThis, '__PosthogExtensions__');
  Reflect.deleteProperty(globalThis, 'posthogErrorWrappingFunctions');
}

describe('real posthog-js telemetry contract', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetModules();
    installBrowserShims();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    restoreBrowserShims();
  });

  it.each([
    { host: '', endpoint: `${ORIGIN}/e/` },
    { host: '  ', endpoint: `${ORIGIN}/e/` },
    { host: undefined, endpoint: 'https://us.i.posthog.com/e/' },
    { host: '/ingest', endpoint: `${ORIGIN}/ingest/e/` },
    { host: 'https://collector.example', endpoint: 'https://collector.example/e/' },
  ])('sends events to $endpoint when the host is $host', async ({ host, endpoint }) => {
    const { createClient } = await import('./client');
    const posthog = (await import('posthog-js/dist/module.no-external')).default;
    const client = createClient('phc_host_test', host, { analytics: true, diagnostics: true });
    // Send synchronously to the fetch stub without batching or async gzip.
    posthog.set_config({ request_batching: false });
    posthog.compression = undefined;
    client.page('/auth/signin');

    const destinations = jest.mocked(fetch).mock.calls.map(([input]) => {
      const { origin, pathname } = new URL(String(input), ORIGIN);
      return origin + pathname;
    });
    expect(destinations).toEqual([endpoint]);
  });

  it('preserves an explicit opt-out across logout and account switches', async () => {
    const { createClient } = await import('./client');
    const posthog = (await import('posthog-js/dist/module.no-external')).default;
    const client = createClient('phc_opt_out_test', 'https://collector.example', {
      analytics: true,
      diagnostics: true,
    });
    posthog.opt_out_capturing();
    expect(posthog.get_explicit_consent_status()).toBe('denied');
    const captured: CaptureResult[] = [];
    const unsubscribe = posthog.on('eventCaptured', (event) => captured.push(event));

    client.page('/auth/password-reset/:code', 'member-1', 'project-1');
    client.reset();
    expect(posthog.get_explicit_consent_status()).toBe('denied');
    client.page('/auth/signin');
    client.page('/env/:envId/flows', 'member-2', 'project-2');
    client.page('/env/:envId/users', 'member-3', 'project-3');
    client.report(new Error('test'));
    unsubscribe();

    expect(posthog.get_explicit_consent_status()).toBe('denied');
    expect(captured).toEqual([]);
  });

  it('allows GeoIP only for the active member across sign-in, account changes and logout', async () => {
    const { createClient } = await import('./client');
    const posthog = (await import('posthog-js/dist/module.no-external')).default;
    const client = createClient('phc_geoip_test', 'https://collector.example', {
      analytics: true,
      diagnostics: true,
    });
    const captured: CaptureResult[] = [];
    const unsubscribe = posthog.on('eventCaptured', (event) => captured.push(event));

    client.page('/auth/signin');
    client.report(new Error('before sign-in'));
    client.page('/select-project', 'member-1');
    client.page('/env/:envId/flows', 'member-1', 'project-1');
    client.report(new Error('signed in'));
    client.page(undefined, 'member-2', 'project-2');
    client.report(new Error('switched accounts'));
    client.reset();
    client.page('/auth/signin');
    client.report(new Error('after logout'));
    unsubscribe();

    const eligible = captured.filter(({ properties }) => !properties.$geoip_disable);
    expect(eligible.map(({ event, properties }) => [event, properties.distinct_id])).toEqual([
      ['$identify', 'member-1'],
      ['$pageview', 'member-1'],
      ['$groupidentify', 'member-1'],
      ['$pageview', 'member-1'],
      ['$exception', 'member-1'],
      ['$identify', 'member-2'],
      ['$groupidentify', 'member-2'],
      ['$exception', 'member-2'],
    ]);
    const disabled = captured.filter(({ properties }) => properties.$geoip_disable === true);
    expect(disabled.map(({ event }) => event)).toEqual([
      '$pageview',
      '$exception',
      '$pageview',
      '$exception',
    ]);
    for (const event of captured) {
      expect(event.properties).not.toHaveProperty('$ip');
    }
  });

  it('produces valid PostHog exception and pageview payloads with zero PII leakage', async () => {
    const captured: CaptureResult[] = [];
    const { createClient } = await import('./client');
    const posthog = (await import('posthog-js/dist/module.no-external')).default;

    const client = createClient('phc_contract_test', 'https://collector.example', {
      analytics: true,
      diagnostics: true,
    });
    const unsubscribe = posthog.on('eventCaptured', (event) => captured.push(event));

    // Confirm local exception-autocapture registered and wrapped global handlers
    // even with remote config and external dependency loading disabled.
    const onerror = (globalThis as unknown as { onerror?: { __POSTHOG_INSTRUMENTED__?: boolean } })
      .onerror;
    const onunhandled = (
      globalThis as unknown as { onunhandledrejection?: { __POSTHOG_INSTRUMENTED__?: boolean } }
    ).onunhandledrejection;
    expect(onerror?.__POSTHOG_INSTRUMENTED__).toBe(true);
    expect(onunhandled?.__POSTHOG_INSTRUMENTED__).toBe(true);

    // 1. Anonymous invite pageview -> identified + grouped pageview -> reset
    client.page('/auth/invite/:inviteCode');
    client.page('/env/:envId/flows', 'member-1', 'project-1');

    // 2. Manual JS exception through real ErrorPropertiesBuilder + stack parser
    const jsError = new TypeError(`Cannot read property of ${SECRET}`);
    jsError.stack = [
      `TypeError: Cannot read property of ${SECRET}`,
      `    at renderPanel (${ORIGIN}/assets/index-abc123.js?token=${SECRET}:42:17)`,
      `    at ${ORIGIN}/assets/chunk-999.js:9:4`,
      '    at thirdParty (https://cdn.other.test/lib.js:1:2)',
    ].join('\n');
    client.report(jsError);

    // 3. GraphQL exceptions matching real backend codes (E0000, GRAPHQL_VALIDATION_FAILED, 500)
    const gqlErr1 = new Error(`sensitive message ${SECRET}`);
    gqlErr1.name = 'GraphQLError';
    client.report(gqlErr1, { operationName: 'GetUser', graphqlCode: 'E0000' });

    const gqlErr2 = new Error(`sensitive message ${SECRET}`);
    gqlErr2.name = 'GraphQLError';
    client.report(gqlErr2, { operationName: 'UpdateProject', graphqlCode: 'E0000' });

    const gqlErr3 = new Error(`sensitive message ${SECRET}`);
    gqlErr3.name = 'GraphQLError';
    client.report(gqlErr3, {
      operationName: 'CheckConfig',
      graphqlCode: 'GRAPHQL_VALIDATION_FAILED',
    });

    const gqlErr4 = new Error(`sensitive message ${SECRET}`);
    gqlErr4.name = 'GraphQLError';
    client.report(gqlErr4, {
      operationName: 'FindProject',
      graphqlCode: 'Internal Server Error',
    });

    // 4. External-only exception should omit stacktrace completely
    const externalErr = new RangeError(`boom ${SECRET}`);
    externalErr.stack = [
      `RangeError: boom ${SECRET}`,
      '    at ext (https://cdn.other.test/ext.js:10:2)',
    ].join('\n');
    client.report(externalErr);

    // 5. Uncaught browser error via real window.onerror preserves handled: false
    const uncaughtErr = new ReferenceError(`leaked ${SECRET}`);
    uncaughtErr.stack = [
      `ReferenceError: leaked ${SECRET}`,
      `    at handleClick (${ORIGIN}/assets/index-abc123.js:18:5)`,
    ].join('\n');
    (
      globalThis as unknown as {
        onerror?: (msg: string, src: string, line: number, col: number, error: Error) => unknown;
      }
    ).onerror?.(
      `Uncaught ReferenceError: leaked ${SECRET}`,
      `${ORIGIN}/assets/index-abc123.js`,
      18,
      5,
      uncaughtErr,
    );

    // 6. Benign browser noise and stale chunk errors are dropped
    const resizeErr = new Error('ResizeObserver loop completed with undelivered notifications.');
    client.report(resizeErr);
    const staleErr = new TypeError(
      'Failed to fetch dynamically imported module: https://app.example.test/assets/old.js',
    );
    client.report(staleErr);

    unsubscribe();

    // Nothing across the entire captured stream may contain sensitive data.
    expect(JSON.stringify(captured)).not.toContain(SECRET);
    expect(JSON.stringify(captured)).not.toContain('referrer.example');

    const pageviews = captured.filter((e) => e.event === '$pageview');
    expect(pageviews).toHaveLength(2);
    expect(pageviews[0].properties).toMatchObject({
      $pathname: '/auth/invite/:inviteCode',
      $host: HOST,
      $current_url: `${ORIGIN}/auth/invite/:inviteCode`,
      $geoip_disable: true,
    });
    expect(pageviews[1].properties).toMatchObject({
      distinct_id: 'member-1',
      $pathname: '/env/:envId/flows',
      $host: HOST,
      $current_url: `${ORIGIN}/env/:envId/flows`,
      $groups: { company: 'project-1' },
    });

    const identify = captured.find((e) => e.event === '$identify');
    expect(identify).toBeDefined();
    expect(identify?.$set).toBeUndefined();
    expect(identify?.$set_once).toBeUndefined();
    expect(identify?.properties.distinct_id).toBe('member-1');
    expect(typeof identify?.properties.$anon_distinct_id).toBe('string');

    const exceptions = captured.filter((e) => e.event === '$exception');
    // 1 manual JS + 4 GraphQL + 1 external-only + 1 uncaught window.onerror (2 benign dropped)
    expect(exceptions).toHaveLength(7);

    // Verify PostHog Cymbal stacktrace contract on real parsed JS frames
    const [
      parsedJs,
      parsedGql1,
      parsedGql2,
      parsedGql3,
      parsedGql4,
      parsedExternal,
      parsedUncaught,
    ] = exceptions;
    expect(parsedJs.properties.$exception_list).toEqual([
      {
        type: 'TypeError',
        value: 'TypeError',
        mechanism: { handled: true },
        stacktrace: {
          type: 'raw',
          frames: [
            {
              platform: 'web:javascript',
              filename: `${ORIGIN}/assets/chunk-999.js`,
              function: '?',
              in_app: true,
              lineno: 9,
              colno: 4,
            },
            {
              platform: 'web:javascript',
              filename: `${ORIGIN}/assets/index-abc123.js`,
              function: 'renderPanel',
              in_app: true,
              lineno: 42,
              colno: 17,
            },
          ],
        },
      },
    ]);
    expect(parsedJs.properties.$browser).toBe('Chrome');
    expect(parsedJs.properties.$os).toBe('Mac OS X');

    // Verify GraphQL string fingerprints and normalized codes
    expect(parsedGql1.properties).toMatchObject({
      operationName: 'GetUser',
      graphqlCode: 'E0000',
      $exception_fingerprint: 'graphql:GetUser:E0000',
    });
    expect(parsedGql2.properties).toMatchObject({
      operationName: 'UpdateProject',
      graphqlCode: 'E0000',
      $exception_fingerprint: 'graphql:UpdateProject:E0000',
    });
    expect(parsedGql3.properties).toMatchObject({
      operationName: 'CheckConfig',
      graphqlCode: 'GRAPHQL_VALIDATION_FAILED',
      $exception_fingerprint: 'graphql:CheckConfig:GRAPHQL_VALIDATION_FAILED',
    });
    expect(parsedGql4.properties).toMatchObject({
      operationName: 'FindProject',
      graphqlCode: 'INTERNAL_SERVER_ERROR',
      $exception_fingerprint: 'graphql:FindProject:INTERNAL_SERVER_ERROR',
    });

    // External-only stacktrace is omitted instead of emitting an empty frames array
    expect(parsedExternal.properties.$exception_list).toEqual([
      {
        type: 'RangeError',
        value: 'RangeError',
        mechanism: { handled: true },
      },
    ]);

    // Uncaught window.onerror preserves handled: false and raw stacktrace contract
    expect(parsedUncaught.properties.$exception_list).toEqual([
      {
        type: 'ReferenceError',
        value: 'ReferenceError',
        mechanism: { handled: false },
        stacktrace: {
          type: 'raw',
          frames: [
            {
              platform: 'web:javascript',
              filename: `${ORIGIN}/assets/index-abc123.js`,
              function: 'handleClick',
              in_app: true,
              lineno: 18,
              colno: 5,
            },
          ],
        },
      },
    ]);
  });
});
