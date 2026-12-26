import type { CaptureResult } from 'posthog-js';
import { isStaleChunkError } from '@/utils/stale-chunk';

export interface TelemetryPolicy {
  analytics: boolean;
  diagnostics: boolean;
}

const benignNotices = [
  'ResizeObserver loop limit exceeded',
  'ResizeObserver loop completed with undelivered notifications',
];

// Error messages, source context and arbitrary frame URLs can all contain customer
// data. Keep the location in our own bundles so issues still group by call site.
function cleanFrame(frame: Record<string, unknown>) {
  if (typeof frame?.filename !== 'string') return [];
  let url: URL;
  try {
    url = new URL(frame.filename, window.location.origin);
  } catch {
    return [];
  }
  if (
    url.origin !== window.location.origin ||
    !/^\/(?:assets\/[\w.-]+\.js|src\/[\w./-]+\.tsx?)$/.test(url.pathname)
  ) {
    return [];
  }
  return [
    {
      filename: url.origin + url.pathname,
      lineno: typeof frame.lineno === 'number' ? frame.lineno : undefined,
      colno: typeof frame.colno === 'number' ? frame.colno : undefined,
      platform: 'web:javascript',
    },
  ];
}

const errorTypes = new Set([
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'AggregateError',
  'DOMException',
  'GraphQLError',
]);

function cleanException(properties: CaptureResult['properties']) {
  const exceptions = properties.$exception_list;
  if (!Array.isArray(exceptions) || !exceptions.length) return null;
  const list = [];
  for (const error of exceptions) {
    if (
      isStaleChunkError(error?.value) ||
      benignNotices.some(
        (notice) => typeof error?.value === 'string' && error.value.startsWith(notice),
      )
    ) {
      return null;
    }
    const type = errorTypes.has(error?.type) ? error.type : 'Error';
    const frames = error?.stacktrace?.frames;
    const stacktrace = Array.isArray(frames) ? { frames: frames.flatMap(cleanFrame) } : undefined;
    list.push({ type, value: type, stacktrace });
  }
  return list;
}

// Run after SDK enrichment. Rebuild the envelope to drop $set/$set_once,
// referrers, raw URLs, UTM parameters and arbitrary new SDK properties.
export function filterEvent(
  data: CaptureResult | null,
  policy: TelemetryPolicy,
  route?: string,
): CaptureResult | null {
  if (!data) return null;
  const { event, uuid, timestamp, properties: p } = data;
  const properties: CaptureResult['properties'] = {
    token: p.token,
    distinct_id: p.distinct_id,
    $lib: p.$lib,
    $lib_version: p.$lib_version,
    $process_person_profile: p.$process_person_profile,
    $geoip_disable: true,
  };

  if (event === '$exception') {
    if (!policy.diagnostics) return null;
    const list = cleanException(p);
    if (!list) return null;
    properties.$exception_list = list;
    properties.$exception_types = list.map(({ type }) => type);
    properties.$exception_values = list.map(({ value }) => value);
    if (typeof p.operationName === 'string' && /^\w{1,100}$/.test(p.operationName)) {
      properties.operationName = p.operationName;
    }
    if (typeof p.graphqlCode === 'string' && /^E\d{4}$/.test(p.graphqlCode)) {
      properties.graphqlCode = p.graphqlCode;
    }
    properties.$browser = p.$browser;
    properties.$browser_version = p.$browser_version;
    properties.$os = p.$os;
  } else {
    if (!policy.analytics) return null;
    switch (event) {
      case '$identify':
        properties.$anon_distinct_id = p.$anon_distinct_id;
        break;
      case '$groupidentify':
        if (p.$group_type !== 'company') return null;
        properties.$group_type = 'company';
        properties.$group_key = p.$group_key;
        break;
      case '$pageview':
        if (!route) return null;
        properties.$pathname = route;
        properties.$current_url = window.location.origin + route;
        properties.$session_id = p.$session_id;
        if (p.$groups?.company) properties.$groups = { company: p.$groups.company };
        break;
      default:
        return null;
    }
  }
  return { event, uuid, timestamp, properties };
}
