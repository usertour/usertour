const mockCreateClient = jest.fn();
const mockLoadClient = jest.fn();

jest.mock('./client', () => {
  mockLoadClient();
  return { createClient: mockCreateClient };
});

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

async function start(key: string | undefined, signals = {}) {
  Object.defineProperty(globalThis, 'navigator', { value: signals, configurable: true });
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
  jest.resetModules();
  jest.resetAllMocks();
});

it.each([
  { key: undefined, signals: {} },
  { key: '  ', signals: {} },
  { key: 'test-key', signals: { doNotTrack: '1' } },
  { key: 'test-key', signals: { globalPrivacyControl: true } },
])('does not load the SDK with %j', async ({ key, signals }) => {
  await start(key, signals);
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
