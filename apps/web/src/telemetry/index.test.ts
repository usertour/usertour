const mockCreateClient = jest.fn();
const mockLoadClient = jest.fn();

jest.mock('./client', () => {
  mockLoadClient();
  return { createClient: mockCreateClient };
});

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

async function start(
  key: string | undefined,
  signals: Record<string, unknown> = {},
  windowSignals?: Record<string, unknown>,
) {
  Object.defineProperty(globalThis, 'navigator', { value: signals, configurable: true });
  if (windowSignals) {
    Object.defineProperty(globalThis, 'window', { value: windowSignals, configurable: true });
  }
  jest.doMock('@/utils/env', () => ({ posthogKey: key, posthogHost: 'https://collector.test' }));
  const telemetry = await import('./index');
  telemetry.initDashboardTelemetry();
  telemetry.initDashboardTelemetry();
  telemetry.trackDashboardPage('/auth/signin');
  await new Promise((resolve) => setImmediate(resolve));
}

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  jest.resetModules();
  jest.resetAllMocks();
});

it.each([
  { key: undefined, signals: {}, windowSignals: undefined },
  { key: '  ', signals: {}, windowSignals: undefined },
  { key: 'test-key', signals: { doNotTrack: '1' }, windowSignals: undefined },
  { key: 'test-key', signals: { doNotTrack: 'yes' }, windowSignals: undefined },
  { key: 'test-key', signals: { msDoNotTrack: '1' }, windowSignals: undefined },
  { key: 'test-key', signals: {}, windowSignals: { doNotTrack: '1' } },
  { key: 'test-key', signals: { globalPrivacyControl: true }, windowSignals: undefined },
])('does not load the SDK with %j', async ({ key, signals, windowSignals }) => {
  await start(key, signals, windowSignals);
  expect(mockLoadClient).not.toHaveBeenCalled();
});

it('loads once and reports the first page with both defaults enabled', async () => {
  const page = jest.fn();
  mockCreateClient.mockReturnValue({ page });
  await start('test-key');
  expect(mockCreateClient).toHaveBeenCalledTimes(1);
  expect(mockCreateClient).toHaveBeenCalledWith('test-key', 'https://collector.test', {
    analytics: true,
    diagnostics: true,
  });
  expect(page).toHaveBeenCalledWith('/auth/signin');
});
