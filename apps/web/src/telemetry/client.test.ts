import posthog from 'posthog-js/dist/module.no-external';
import { createClient } from './client';

jest.mock('posthog-js/dist/exception-autocapture', () => ({}));
jest.mock('posthog-js/dist/module.no-external', () => ({
  __esModule: true,
  default: {
    init: jest.fn(),
    identify: jest.fn(),
    getGroups: jest.fn(() => ({})),
    group: jest.fn(),
    get_explicit_consent_status: jest.fn(() => 'pending'),
    opt_out_capturing: jest.fn(),
    reset: jest.fn(),
    resetGroups: jest.fn(),
    capture: jest.fn(),
    captureException: jest.fn(),
  },
}));

const policy = { analytics: true, diagnostics: true };
beforeEach(() => {
  jest.clearAllMocks();
});

it('enables exception reporting but disables remote configuration, replay and interaction capture', () => {
  createClient('test-key', 'https://collector.example', policy);
  expect(posthog.init).toHaveBeenCalledWith(
    'test-key',
    expect.objectContaining({
      api_host: 'https://collector.example',
      persistence: 'memory',
      advanced_disable_flags: true,
      capture_pageview: false,
      capture_pageleave: false,
      capture_exceptions: true,
      autocapture: false,
      enable_heatmaps: false,
      disable_session_recording: true,
      before_send: expect.any(Function),
    }),
  );
});

it('clears the previous member and project when the account changes or signs out', () => {
  const client = createClient('key', undefined, policy);
  client.page('/env/:envId/flows', 'first', 'project1');
  client.page('/env/:envId/checklists', 'first', 'project2');
  expect(posthog.identify).toHaveBeenCalledTimes(1);
  expect(posthog.identify).toHaveBeenCalledWith('first');
  expect(posthog.group).toHaveBeenLastCalledWith('company', 'project2');
  jest.mocked(posthog.getGroups).mockReturnValueOnce({ company: 'project2' });
  client.page('/select-project', 'first');
  expect(posthog.resetGroups).toHaveBeenCalled();
  client.page('/select-project', 'second');
  expect(posthog.reset).toHaveBeenCalledWith(true);
  expect(posthog.identify).toHaveBeenLastCalledWith('second');
  client.reset();
  expect(posthog.reset).toHaveBeenCalledTimes(2);
  expect(posthog.opt_out_capturing).not.toHaveBeenCalled();
});

it('clears a failed identification so the same member can be identified again', () => {
  const client = createClient('key', undefined, policy);
  jest.mocked(posthog.identify).mockImplementationOnce(() => {
    throw new Error('identify failed');
  });
  expect(() => client.page('/select-project', 'member')).toThrow('identify failed');
  expect(posthog.reset).toHaveBeenCalledWith(true);
  expect(posthog.capture).not.toHaveBeenCalled();
  client.page('/select-project', 'member');
  expect(posthog.identify).toHaveBeenCalledTimes(2);
});

it('does not attach identity or page history to diagnostics-only sessions', () => {
  const client = createClient('key', undefined, { ...policy, analytics: false });
  client.page('/project/:projectId/settings/account', 'member', 'project');
  client.report(new Error('test'));
  expect(posthog.identify).not.toHaveBeenCalled();
  expect(posthog.group).not.toHaveBeenCalled();
  expect(posthog.capture).not.toHaveBeenCalled();
  expect(posthog.captureException).toHaveBeenCalledTimes(1);
});
