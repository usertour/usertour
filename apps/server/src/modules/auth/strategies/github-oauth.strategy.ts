import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Profile, Strategy } from 'passport-github2';

import { AuthService } from '../services/auth.service';
import { OAuthError } from '@/modules/common/errors/errors';

@Injectable()
export class GithubOauthStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    const mockOrigin = configService.get<string>('auth.mockatoo.origin');
    const useMock = configService.get<boolean>('auth.mockatoo.enabled');

    super({
      clientID: useMock ? 'mockatoo' : configService.get('auth.github.clientId'),
      clientSecret: useMock ? 'mockatoo-secret' : configService.get('auth.github.clientSecret'),
      callbackURL: configService.get('auth.github.callbackUrl'),
      scope: ['read:user', 'user:email'],
      ...(useMock && {
        authorizationURL: `${mockOrigin}/github/login/oauth/authorize`,
        tokenURL: `${mockOrigin}/github/login/oauth/access_token`,
        userProfileURL: `${mockOrigin}/github/api/v3/user`,
      }),
      passReqToCallback: true,
    });
  }

  async validate(req: any, accessToken: string, refreshToken: string, profile: Profile) {
    let inviteCode: string | undefined;
    if (req.query.state) {
      try {
        const stateData = JSON.parse(Buffer.from(req.query.state, 'base64').toString());
        inviteCode = stateData.inviteCode;
      } catch (_) {
        throw new OAuthError();
      }
    }

    return this.authService.oauthValidate(accessToken, refreshToken, profile, inviteCode);
  }
}
