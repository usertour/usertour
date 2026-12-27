import type { CaptureResult } from 'posthog-js';
import { isStaleChunkError } from '@/utils/stale-chunk';

export interface TelemetryPolicy {
  analytics: boolean;
  diagnostics: boolean;
}

export interface CleanStackFrame {
  platform: 'web:javascript';
  filename: string;
  function: string;
  in_app: true;
  lineno?: number;
  colno?: number;
}

export interface CleanException {
  type: string;
  value: string;
  mechanism?: { handled: boolean };
  stacktrace?: {
    type: 'raw';
    frames: CleanStackFrame[];
  };
}

const UNKNOWN_FUNCTION = '?';

const benignNotices = [
  'ResizeObserver loop limit exceeded',
  'ResizeObserver loop completed with undelivered notifications',
];

// Only allow simple JS identifiers (including dotted/minified names). Anything
// else — eval descriptions, URLs, whitespace, or missing values — falls back to
// PostHog's standard unknown-function placeholder so Cymbal's required `function`
// string field is always satisfied without leaking dynamic strings.
function cleanFunctionName(name: unknown): string {
  if (typeof name === 'string' && /^[\w$.]{1,80}$/.test(name)) {
    return name;
  }
  return UNKNOWN_FUNCTION;
}

// Error messages, source context and arbitrary frame URLs can all contain customer
// data. Keep the location in our own bundles so issues still group by call site.
function cleanFrame(frame: Record<string, unknown>): CleanStackFrame[] {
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
      platform: 'web:javascript',
      filename: url.origin + url.pathname,
      function: cleanFunctionName(frame.function),
      in_app: true,
      ...(typeof frame.lineno === 'number' ? { lineno: frame.lineno } : {}),
      ...(typeof frame.colno === 'number' ? { colno: frame.colno } : {}),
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

// Codes the GraphQL server emits for unexpected failures (GqlConfigService.toResponse):
// E0000 (UnknownError), GRAPHQL_VALIDATION_FAILED (stale build), and HTTP 500's
// status text ('Internal Server Error'). Catalogue business errors (E0001..E9999)
// are filtered before reaching telemetry.
const UNEXPECTED_GRAPHQL_CODES = new Map<string, string>([
  ['E0000', 'E0000'],
  ['GRAPHQL_VALIDATION_FAILED', 'GRAPHQL_VALIDATION_FAILED'],
  ['Internal Server Error', 'INTERNAL_SERVER_ERROR'],
  ['INTERNAL_SERVER_ERROR', 'INTERNAL_SERVER_ERROR'],
]);

function cleanGraphqlCode(code: unknown): string | undefined {
  if (typeof code !== 'string') return undefined;
  return UNEXPECTED_GRAPHQL_CODES.get(code);
}

function cleanException(properties: CaptureResult['properties']): CleanException[] | null {
  const exceptions = properties.$exception_list;
  if (!Array.isArray(exceptions) || !exceptions.length) return null;
  const list: CleanException[] = [];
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
    const cleanedFrames = Array.isArray(frames) ? frames.flatMap(cleanFrame) : [];
    const stacktrace = cleanedFrames.length
      ? { type: 'raw' as const, frames: cleanedFrames }
      : undefined;
    const handled = error?.mechanism?.handled;
    const mechanism = typeof handled === 'boolean' ? { handled } : undefined;
    list.push({
      type,
      value: type,
      ...(mechanism ? { mechanism } : {}),
      ...(stacktrace ? { stacktrace } : {}),
    });
  }
  return list;
}

// Run after SDK enrichment. Rebuild the envelope to drop $set/$set_once,
// referrers, raw URLs, UTM parameters and arbitrary new SDK properties.
export function filterEvent(
  data: CaptureResult | null,
  policy: TelemetryPolicy,
  route?: string,
  memberId?: string,
): CaptureResult | null {
  if (!data) return null;
  const { event, uuid, timestamp, properties: p } = data;
  const properties: CaptureResult['properties'] = {
    token: p.token,
    distinct_id: p.distinct_id,
    $lib: p.$lib,
    $lib_version: p.$lib_version,
    $process_person_profile: p.$process_person_profile,
  };

  // Only signed-in pageviews need country attribution. IP retention is a separate project setting.
  if (event !== '$pageview' || !memberId || p.distinct_id !== memberId) {
    properties.$geoip_disable = true;
  }

  if (event === '$exception') {
    if (!policy.diagnostics) return null;
    const list = cleanException(p);
    if (!list) return null;
    properties.$exception_list = list;
    properties.$exception_types = list.map(({ type }) => type);
    properties.$exception_values = list.map(({ value }) => value);
    const operationName =
      typeof p.operationName === 'string' && /^\w{1,100}$/.test(p.operationName)
        ? p.operationName
        : undefined;
    const graphqlCode = cleanGraphqlCode(p.graphqlCode);
    if (operationName) {
      properties.operationName = operationName;
    }
    if (graphqlCode) {
      properties.graphqlCode = graphqlCode;
    }
    if (list[0]?.type === 'GraphQLError') {
      properties.$exception_fingerprint = `graphql:${operationName ?? 'unknown'}:${graphqlCode ?? 'unknown'}`;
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
        properties.$host = window.location.host;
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
