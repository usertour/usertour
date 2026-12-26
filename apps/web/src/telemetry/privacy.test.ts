import type { CaptureResult } from 'posthog-js';
import { filterEvent } from './privacy';

const policy = { analytics: true, diagnostics: true };
const origin = 'https://app.example.test';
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
      value: { location: { origin } },
      configurable: true,
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('keeps only the route template and active project on page views', () => {
    const path = '/auth/invite/:inviteCode';
    const result = filterEvent(event('$pageview'), policy, path);
    expect(result?.properties).toMatchObject({
      $current_url: origin + path,
      $pathname: path,
      $groups: { company: 'project' },
      distinct_id: 'member',
      token: 'public-key',
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(filterEvent(event('$pageview'), policy)).toBeNull();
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

  it('strips free text, source lines and foreign URLs from exceptions', () => {
    const result = filterEvent(
      event('$exception', {
        $exception_list: [
          {
            type: 'TypeError',
            value: secret,
            stacktrace: {
              frames: [
                {
                  filename: `${origin}/assets/index-23.js?token=${secret}#x`,
                  lineno: 8,
                  colno: 3,
                  context_line: secret,
                },
                { filename: `https://external.test/assets/${secret}` },
                { filename: `${origin}/auth/registration/${secret}` },
              ],
            },
          },
        ],
        $exception_steps: [secret],
        componentStack: secret,
        operationName: 'GetUser',
        graphqlCode: 'E0000',
      }),
      policy,
    );
    expect(result?.properties).toMatchObject({
      $exception_list: [
        {
          type: 'TypeError',
          stacktrace: {
            frames: [{ filename: `${origin}/assets/index-23.js`, lineno: 8, colno: 3 }],
          },
        },
      ],
      operationName: 'GetUser',
      graphqlCode: 'E0000',
    });
    expect(JSON.stringify(result)).not.toContain(secret);
  });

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
    expect(filterEvent(exception, diagnosticsOnly)).not.toBeNull();
    expect(filterEvent(event('$identify'), diagnosticsOnly)).toBeNull();
    expect(filterEvent(event('$pageview'), diagnosticsOnly, '/auth/signin')).toBeNull();
    expect(filterEvent(exception, { ...policy, diagnostics: false })).toBeNull();
  });
});
