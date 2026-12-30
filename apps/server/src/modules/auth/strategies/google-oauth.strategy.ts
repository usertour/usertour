import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Profile, Strategy } from 'passport-google-oauth20';

import { AuthService } from '../services/auth.service';
import { OAuthError } from '@/modules/common/errors/errors';

@Injectable()
export class GoogleOauthStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    const mockOrigin = configService.get<string>('auth.mockatoo.origin');
    const useMock = configService.get<boolean>('auth.mockatoo.enabled');

    super({
      clientID: useMock ? 'mockatoo' : configService.get('auth.google.clientId'),
      clientSecret: useMock ? 'mockatoo-secret' : configService.get('auth.google.clientSecret'),
      callbackURL: configService.get('auth.google.callbackUrl'),
      scope: ['profile', 'email'],
      ...(useMock && {
        authorizationURL: `${mockOrigin}/google/o/oauth2/v2/auth`,
        tokenURL: `${mockOrigin}/google/token`,
        userProfileURL: `${mockOrigin}/google/v1/userinfo`,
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
