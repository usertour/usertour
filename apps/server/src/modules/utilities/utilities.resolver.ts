import { Public } from '@/modules/auth/decorators/public.decorator';
import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { resolveMcpResource, resolveOrigin } from '@/modules/common/utils/resolve-origin.util';
import { UserDTO } from '@/modules/users/dtos/user.dto';
import { ConfigService } from '@nestjs/config';
import { Args, Context, Query, Resolver } from '@nestjs/graphql';
import { Request } from 'express';
import { GlobalConfigDTO } from './dtos/global-config.dto';
import { OEmbedDTO } from './dtos/oembed.dto';
import { UtilitiesService } from './services/utilities.service';

@Resolver()
export class UtilitiesResolver {
  constructor(
    private utilitiesService: UtilitiesService,
    private configService: ConfigService,
  ) {}

  @Query(() => OEmbedDTO)
  async queryOembedInfo(@UserEntity() _: UserDTO, @Args('url') url: string) {
    return this.utilitiesService.queryOembedInfo(url);
  }

  @Public()
  @Query(() => GlobalConfigDTO)
  async globalConfig(@Context() context: { req?: Request }) {
    // URLs resolve at the transport boundary (services take data, not the
    // Express request — house rule): configured value first, else derived
    // from the request. `req` is absent over the legacy websocket transport
    // (installSubscriptionHandlers) — the helpers tolerate that and yield ''.
    return this.utilitiesService.globalConfig({
      apiUrl: resolveOrigin(this.configService, context.req),
      mcpServerUrl: resolveMcpResource(this.configService, context.req),
    });
  }
}
