import { GithubOauthStrategy } from './github-oauth.strategy';
import { GoogleOauthStrategy } from './google-oauth.strategy';

describe('Mockatoo OAuth strategies', () => {
  const origin = 'https://app.mockatoo.globalunderdog.com';
  const config = {
    get: (key: string) =>
      ({
        'auth.mockatoo.enabled': true,
        'auth.mockatoo.origin': origin,
        'auth.github.callbackUrl': 'http://localhost:3000/api/auth/github/callback',
        'auth.github.clientId': 'github-client',
        'auth.github.clientSecret': 'github-secret',
        'auth.google.callbackUrl': 'http://localhost:3000/api/auth/google/callback',
        'auth.google.clientId': 'google-client',
        'auth.google.clientSecret': 'google-secret',
      })[key],
  };

  it('configures GitHub Passport with Mockatoo when enabled outside production', () => {
    const strategy = new GithubOauthStrategy(config as any, {} as any) as any;

    expect(strategy._oauth2._clientId).toBe('mockatoo');
    expect(strategy._oauth2._authorizeUrl).toBe(`${origin}/github/login/oauth/authorize`);
  });

  it('configures Google Passport with Mockatoo when enabled outside production', () => {
    const strategy = new GoogleOauthStrategy(config as any, {} as any) as any;

    expect(strategy._oauth2._clientId).toBe('mockatoo');
    expect(strategy._oauth2._authorizeUrl).toBe(`${origin}/google/o/oauth2/v2/auth`);
  });
});
