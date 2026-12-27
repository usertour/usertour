import { createElement, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '@usertour/i18n/en-US/ui';
import zh from '@usertour/i18n/zh-Hans/ui';
import { SsoLogin } from './sso';

// Keep the SSO decision, notice, and translations real while rendering without a browser.
let mockSelfHosted: boolean | undefined;
let mockConfigLoading: boolean;
let mockProviders: { id: string; name: string }[];

jest.mock('@/contexts/app-context', () => ({
  useAppContext: () => ({
    globalConfig: mockSelfHosted === undefined ? undefined : { isSelfHostedMode: mockSelfHosted },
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
    mockSelfHosted = false;
    mockConfigLoading = false;
    mockProviders = [
      { id: 'one', name: 'First' },
      { id: 'two', name: 'Second' },
    ];
  });

  it('waits for deployment configuration even if the providers arrive first', () => {
    mockSelfHosted = undefined;
    mockConfigLoading = true;
    expect(renderLogin()).not.toContain('<button');
  });

  it.each(['en', 'zh-Hans'])('renders one pair of Cloud links for all providers in %s', (lng) => {
    const html = renderLogin(lng);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.match(/href="https:\/\/www\.usertour\.io\/terms"/g)).toHaveLength(1);
    expect(html.match(/href="https:\/\/www\.usertour\.io\/privacy"/g)).toHaveLength(1);
    expect(html.match(/target="_blank"/g)).toHaveLength(2);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
  });

  it.each([true, undefined])('omits Cloud terms when isSelfHostedMode is %s', (mode) => {
    mockSelfHosted = mode;
    expect(renderLogin()).not.toContain('www.usertour.io');
  });

  it('omits the notice when there is no SSO action', () => {
    mockProviders = [];
    expect(renderLogin()).not.toContain('www.usertour.io');
  });
});
