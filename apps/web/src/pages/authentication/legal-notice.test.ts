import { createElement, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@usertour/i18n/en-US/ui';
import zh from '@usertour/i18n/zh-Hans/ui';
import type { GlobalConfig } from '@usertour/types';
import { SsoLogin } from './sso';

// Keep the SSO decision, notice, and translations real while rendering without a browser.
const terms = 'https://legal.example.org/terms';
const privacy = 'https://example.org/privacy#data';
let mockConfig:
  | Pick<GlobalConfig, 'termsOfServiceUrl' | 'privacyPolicyUrl' | 'isSelfHostedMode'>
  | undefined;
let mockConfigLoading: boolean;
let mockProviders: { id: string; name: string }[];

jest.mock('@/contexts/app-context', () => ({
  useAppContext: () => ({
    globalConfig: mockConfig,
    globalConfigLoading: mockConfigLoading,
  }),
}));
jest.mock('@usertour/data', () => ({
  useGetProjectSsoLoginQuery: () => ({ providers: mockProviders, loading: false }),
}));
jest.mock('react-router-dom', () => ({
  useParams: () => ({ projectId: 'test' }),
  useSearchParams: () => [new URLSearchParams()],
}));
jest.mock('./components/auth-card', () => ({
  AuthCard: ({ children }: PropsWithChildren) => children,
}));
jest.mock('@usertour/ui', () => ({ Button: 'button' }));
jest.mock('@usertour/icons', () => ({ SpinnerIcon: () => null, RiLockFill: () => null }));
jest.mock('@/utils/env', () => ({ apiUrl: '' }));

const renderLogin = (lng = 'en') => {
  const i18n = createInstance();
  i18n.init({ lng, defaultNS: 'ui', resources: { en: { ui: en }, 'zh-Hans': { ui: zh } } });
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(SsoLogin)));
};

describe('SSO legal notice', () => {
  beforeEach(() => {
    mockConfig = { isSelfHostedMode: false, termsOfServiceUrl: terms, privacyPolicyUrl: privacy };
    mockConfigLoading = false;
    mockProviders = [
      { id: 'one', name: 'First' },
      { id: 'two', name: 'Second' },
    ];
  });

  it('waits for deployment configuration even if the providers arrive first', () => {
    mockConfig = undefined;
    mockConfigLoading = true;
    expect(renderLogin()).not.toContain('<button');
  });

  it.each([
    ['en', 'Terms of Service', 'Privacy Policy'],
    ['zh-Hans', '服务条款', '隐私政策'],
  ])('renders one localized notice for all providers in %s', (lng, termsLabel, privacyLabel) => {
    const html = renderLogin(lng);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html).toContain(`href="${terms}"`);
    expect(html).toContain(`href="${privacy}"`);
    expect(html).toContain(`>${termsLabel}</a>`);
    expect(html).toContain(`>${privacyLabel}</a>`);
    expect(html).not.toContain('Usertour');
    expect(html.match(/target="_blank"/g)).toHaveLength(2);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
  });

  it.each([false, true])(
    'uses only configured links when isSelfHostedMode is %s',
    (isSelfHostedMode) => {
      mockConfig = { isSelfHostedMode, termsOfServiceUrl: '', privacyPolicyUrl: '' };
      expect(renderLogin()).not.toContain('<p');

      mockConfig.termsOfServiceUrl = terms;
      const termsOnly = renderLogin();
      expect(termsOnly.match(/<a /g)).toHaveLength(1);
      expect(termsOnly).toContain(`href="${terms}"`);
      expect(termsOnly).toContain('By continuing, you agree to the');
      expect(termsOnly).not.toContain('Privacy Policy');

      mockConfig = { isSelfHostedMode, termsOfServiceUrl: '', privacyPolicyUrl: privacy };
      const privacyOnly = renderLogin();
      expect(privacyOnly.match(/<a /g)).toHaveLength(1);
      expect(privacyOnly).toContain(`href="${privacy}"`);
      expect(privacyOnly).toContain('Privacy Policy');
      expect(privacyOnly).not.toContain('agree');
      expect(privacyOnly).not.toContain('Terms of Service');
    },
  );

  it('does not invent links if the configuration is unavailable', () => {
    mockConfig = undefined;
    expect(renderLogin()).not.toContain('<a ');
  });

  it('omits the notice when there is no SSO action', () => {
    mockProviders = [];
    expect(renderLogin()).not.toContain('<a ');
  });
});
