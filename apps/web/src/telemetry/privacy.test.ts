import type { CaptureResult } from 'posthog-js';
import { filterEvent } from './privacy';

const policy = { analytics: true, diagnostics: true };
const host = 'app.example.test';
const origin = `https://${host}`;
const secret = 'private@example.test';

function event(name: string, properties = {}): CaptureResult {
  return {
    uuid: 'event-id',
    event: name,
    $set: { email: secret },
    $set_once: { $initial_referrer: secret },
    properties: {
      token: 'public-key',
      distinct_id: 'member',
      $current_url: `${origin}/auth/invite/${secret}`,
      $referrer: secret,
      $groups: { company: 'project', unknown: secret },
      $set: { name: secret },
      $exception_values: [secret],
      ...properties,
    },
  };
}

describe('dashboard telemetry output', () => {
  beforeAll(() => {
    Object.defineProperty(globalThis, 'window', {
      value: { location: { origin, host } },
      configurable: true,
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('keeps only the route template, host and active project on page views', () => {
    const path = '/auth/invite/:inviteCode';
    const result = filterEvent(event('$pageview'), policy, path);
    expect(result?.properties).toMatchObject({
      $current_url: origin + path,
      $host: host,
      $pathname: path,
      $groups: { company: 'project' },
      distinct_id: 'member',
      token: 'public-key',
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(filterEvent(event('$pageview'), policy)).toBeNull();
  });

  it.each([
    ['$pageview', {}],
    ['$identify', { $anon_distinct_id: 'anonymous' }],
    ['$groupidentify', { $group_type: 'company', $group_key: 'project' }],
    ['$exception', { $exception_list: [{ type: 'Error', value: 'failure' }] }],
  ] as const)('requires a matching member for GeoIP on %s', (name, fields) => {
    const input = event(name, {
      ...fields,
      $ip: '192.0.2.1',
      $geoip_country_code: 'US',
      $geoip_disable: false,
    });
    const path = '/select-project';
    const result = filterEvent(input, policy, path, 'member');
    expect(result?.properties).not.toHaveProperty('$geoip_disable');
    expect(result?.properties).not.toHaveProperty('$ip');
    expect(result?.properties).not.toHaveProperty('$geoip_country_code');
    expect(filterEvent(input, policy, path, 'other')?.properties.$geoip_disable).toBe(true);
    expect(filterEvent(input, policy, path)?.properties.$geoip_disable).toBe(true);
  });

  it('keeps the IDs needed for identity changes without copying profile attributes', () => {
    const result = filterEvent(event('$identify', { $anon_distinct_id: 'anonymous' }), policy);
    expect(result?.properties.$anon_distinct_id).toBe('anonymous');
    expect(JSON.stringify(result)).not.toContain(secret);
    const group = filterEvent(
      event('$groupidentify', {
        $group_type: 'company',
        $group_key: 'project',
        $group_set: { name: secret },
      }),
      policy,
    );
    expect(group?.properties.$group_key).toBe('project');
    expect(JSON.stringify(group)).not.toContain(secret);
  });

  it.each(['$snapshot', '$autocapture', '$heatmap', '$pageleave', 'clicked_log_in', 'new_event'])(
    'rejects events outside the allowlist (%s)',
    (name) => expect(filterEvent(event(name), policy, '/auth/signin')).toBeNull(),
  );

  it('preserves PostHog raw stacktrace contract while stripping free text, source lines and foreign URLs', () => {
    const result = filterEvent(
      event('$exception', {
        $exception_list: [
          {
            type: 'TypeError',
            value: secret,
            mechanism: { type: 'generic', handled: true, synthetic: false },
            stacktrace: {
              type: 'raw',
              frames: [
                {
                  filename: `${origin}/assets/index-23.js?token=${secret}#x`,
                  function: 'renderStep',
                  lineno: 8,
                  colno: 3,
                  in_app: true,
                  context_line: secret,
                },
                {
                  filename: `${origin}/assets/chunk-9.js`,
                  function: `eval at ${secret} (https://evil.test)`,
                  lineno: 12,
                },
                { filename: `https://external.test/assets/${secret}`, function: 'externalFn' },
                { filename: `${origin}/auth/registration/${secret}`, function: 'routeFn' },
              ],
            },
          },
        ],
        $exception_steps: [secret],
        componentStack: secret,
      }),
      policy,
    );
    expect(result?.properties.$exception_list).toEqual([
      {
        type: 'TypeError',
        value: 'TypeError',
        mechanism: { handled: true },
        stacktrace: {
          type: 'raw',
          frames: [
            {
              platform: 'web:javascript',
              filename: `${origin}/assets/index-23.js`,
              function: 'renderStep',
              in_app: true,
              lineno: 8,
              colno: 3,
            },
            {
              platform: 'web:javascript',
              filename: `${origin}/assets/chunk-9.js`,
              function: '?',
              in_app: true,
              lineno: 12,
            },
          ],
        },
      },
    ]);
    expect(result?.properties.$exception_fingerprint).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('omits stacktrace when all frames are filtered out', () => {
    const result = filterEvent(
      event('$exception', {
        $exception_list: [
          {
            type: 'ReferenceError',
            value: secret,
            stacktrace: {
              type: 'raw',
              frames: [{ filename: 'https://external.test/vendor.js', function: 'vendor' }],
            },
          },
        ],
      }),
      policy,
    );
    expect(result?.properties.$exception_list).toEqual([
      { type: 'ReferenceError', value: 'ReferenceError' },
    ]);
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it.each([
    {
      operationName: 'GetUser',
      rawCode: 'E0000',
      expectedCode: 'E0000',
      expectedFingerprint: 'graphql:GetUser:E0000',
    },
    {
      operationName: 'UpdateProject',
      rawCode: 'E0000',
      expectedCode: 'E0000',
      expectedFingerprint: 'graphql:UpdateProject:E0000',
    },
    {
      operationName: 'CheckConfig',
      rawCode: 'GRAPHQL_VALIDATION_FAILED',
      expectedCode: 'GRAPHQL_VALIDATION_FAILED',
      expectedFingerprint: 'graphql:CheckConfig:GRAPHQL_VALIDATION_FAILED',
    },
    {
      operationName: 'FindProject',
      rawCode: 'Internal Server Error',
      expectedCode: 'INTERNAL_SERVER_ERROR',
      expectedFingerprint: 'graphql:FindProject:INTERNAL_SERVER_ERROR',
    },
    {
      operationName: 'FindProject',
      rawCode: 'BAD_USER_INPUT',
      expectedCode: undefined,
      expectedFingerprint: 'graphql:FindProject:unknown',
    },
    {
      operationName: 'FindProject',
      rawCode: secret,
      expectedCode: undefined,
      expectedFingerprint: 'graphql:FindProject:unknown',
    },
  ])(
    'allowlists GraphQL codes and builds string fingerprint ($operationName / $rawCode)',
    ({ operationName, rawCode, expectedCode, expectedFingerprint }) => {
      const result = filterEvent(
        event('$exception', {
          $exception_list: [{ type: 'GraphQLError', value: secret }],
          operationName,
          graphqlCode: rawCode,
        }),
        policy,
      );
      expect(result?.properties.operationName).toBe(operationName);
      expect(result?.properties.graphqlCode).toBe(expectedCode);
      expect(result?.properties.$exception_fingerprint).toBe(expectedFingerprint);
      expect(JSON.stringify(result)).not.toContain(secret);
    },
  );

  it.each([
    'ResizeObserver loop limit exceeded',
    'ResizeObserver loop completed with undelivered notifications.',
    'Failed to fetch dynamically imported module: /assets/old.js',
  ])('ignores expected browser noise (%s)', (value) => {
    expect(filterEvent(event('$exception', { $exception_list: [{ value }] }), policy)).toBeNull();
  });

  it('allows diagnostics and product analytics to be disabled independently', () => {
    const exception = event('$exception', {
      $exception_list: [{ type: 'Error', value: 'failure' }],
    });
    const diagnosticsOnly = { ...policy, analytics: false };
    expect(filterEvent(exception, diagnosticsOnly)?.properties.$geoip_disable).toBe(true);
    expect(filterEvent(event('$identify'), diagnosticsOnly)).toBeNull();
    expect(filterEvent(event('$pageview'), diagnosticsOnly, '/auth/signin')).toBeNull();
    expect(filterEvent(exception, { ...policy, diagnostics: false })).toBeNull();
  });
});
